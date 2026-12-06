import email.utils
import json
import logging
import secrets
import smtplib
import threading
import urllib.error
import urllib.request
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import authenticate, get_user_model, login, logout
from django.contrib.auth.hashers import check_password
from django.contrib.auth.password_validation import validate_password
from django.core.cache import cache
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import EmailMessage
from django.db import close_old_connections, transaction
from django.http import HttpResponse, JsonResponse
from django.middleware.csrf import get_token
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt, ensure_csrf_cookie
from django.views.decorators.http import require_POST
from rest_framework import permissions, serializers, status, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.response import Response
from rest_framework.views import APIView

from . import payments
from .agreements import (
    apply_checkout_session,
    clean_signature_strokes,
    deposit_amount,
    get_signature,
    paid_deposit,
    proposal_document_hash,
)
from .models import (
    AccountProfile,
    Company,
    DepositPayment,
    Proposal,
    ProposalSignature,
    SecurityAlert,
    SecurityAuditLog,
    StaffInvite,
    UserSession,
)
from .pdf import render_proposal_pdf
from .permissions import (
    IsActiveCompanyAccount,
    IsPlatformOwner,
    IsProposalCompanyMember,
)
from .security import (
    active_sessions_queryset,
    check_login_rate_limit,
    clear_login_failures,
    get_client_ip,
    get_or_create_owner_company,
    get_user_agent,
    get_user_profile,
    hash_token,
    is_platform_owner,
    log_audit_event,
    record_login_failure,
    register_login_session,
    revoke_user_sessions,
    suspend_company_account,
    suspend_user_account,
    unblock_company_account,
    unblock_user_account,
)
from .serializers import (
    AcceptInviteSerializer,
    CompanyAdminSerializer,
    CompanyPublicSerializer,
    CreateStaffInviteSerializer,
    CreateStaffUserSerializer,
    OwnerUserSerializer,
    ProposalSerializer,
    PublicCustomerProposalSerializer,
    ReasonSerializer,
    SecurityAlertSerializer,
    SecurityAuditLogSerializer,
    StaffInviteSerializer,
)

User = get_user_model()
logger = logging.getLogger(__name__)


def require_csrf(view_func):
    """Re-enable Django's CsrfViewMiddleware on unauthenticated DRF POST views."""
    view_func.csrf_exempt = False
    return view_func


def _serialize_auth_user(user):
    profile = get_user_profile(user)
    owner = is_platform_owner(user)
    company_data = (
        CompanyPublicSerializer(profile.company).data
        if profile and profile.company
        else None
    )
    payload = {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "full_name": (profile.full_name if profile and profile.full_name else user.get_full_name()) or user.username,
        "role": AccountProfile.ROLE_PLATFORM_OWNER if owner else (profile.role if profile else None),
        "is_platform_owner": owner,
        "company": company_data,
        "active_session_count": active_sessions_queryset(user).count(),
    }
    if owner:
        payload["unacknowledged_alert_count"] = SecurityAlert.objects.filter(acknowledged=False).count()
    return payload


@api_view(["GET"])
@permission_classes([permissions.AllowAny])
def health(request):
    return Response({
        "status": "ok",
        "product": "AlignSolar — Proposal Studio",
    })


@api_view(["GET"])
@permission_classes([permissions.AllowAny])
@ensure_csrf_cookie
def csrf_cookie(request):
    return Response({"csrfToken": get_token(request)})


@require_csrf
@api_view(["POST"])
@permission_classes([permissions.AllowAny])
def auth_login(request):
    username = (request.data.get("username") or "").strip()
    password = request.data.get("password") or ""
    ip_address = get_client_ip(request)
    user_agent = get_user_agent(request)

    allowed, retry_after = check_login_rate_limit(ip_address, username)
    if not allowed:
        log_audit_event(
            SecurityAuditLog.EVENT_LOGIN_FAILED,
            "Rate limit exceeded for repeated failed logins.",
            actor_label=username or "anonymous",
            target_username=username,
            ip_address=ip_address,
            user_agent=user_agent,
            metadata={"rate_limited": True, "retry_after_seconds": retry_after},
        )
        return Response(
            {"detail": f"Too many failed login attempts. Try again in {retry_after} seconds."},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
            headers={"Retry-After": str(retry_after)},
        )

    user = authenticate(request, username=username, password=password)
    if user is None:
        record_login_failure(ip_address, username)
        log_audit_event(
            SecurityAuditLog.EVENT_LOGIN_FAILED,
            "Invalid username or password.",
            actor_label=username or "anonymous",
            target_username=username,
            ip_address=ip_address,
            user_agent=user_agent,
        )
        return Response(
            {"detail": "Invalid username or password."},
            status=status.HTTP_401_UNAUTHORIZED,
        )

    profile = get_user_profile(user)
    owner = is_platform_owner(user)

    if not user.is_active:
        log_audit_event(
            SecurityAuditLog.EVENT_LOGIN_FAILED,
            "Login blocked: user account is inactive.",
            actor_label=user.username,
            target_user=user,
            target_company=profile.company if profile else None,
            ip_address=ip_address,
            user_agent=user_agent,
        )
        return Response(
            {"detail": "This account is inactive. Contact the platform owner."},
            status=status.HTTP_403_FORBIDDEN,
        )

    if not owner:
        if profile is None or profile.company_id is None:
            log_audit_event(
                SecurityAuditLog.EVENT_LOGIN_FAILED,
                "Login blocked: account has no assigned company profile.",
                actor_label=user.username,
                target_user=user,
                ip_address=ip_address,
                user_agent=user_agent,
            )
            return Response(
                {"detail": "Account is not assigned to an active company."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if profile.is_suspended:
            log_audit_event(
                SecurityAuditLog.EVENT_LOGIN_FAILED,
                f"Login blocked: user is suspended ({profile.suspended_reason or 'no reason recorded'}).",
                actor_label=user.username,
                target_user=user,
                target_company=profile.company,
                ip_address=ip_address,
                user_agent=user_agent,
            )
            return Response(
                {"detail": "Your account is suspended. Contact the platform owner."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if profile.company.is_suspended:
            log_audit_event(
                SecurityAuditLog.EVENT_LOGIN_FAILED,
                f"Login blocked: company '{profile.company.name}' is suspended.",
                actor_label=user.username,
                target_user=user,
                target_company=profile.company,
                ip_address=ip_address,
                user_agent=user_agent,
            )
            return Response(
                {"detail": "Your company account is suspended. Contact the platform owner."},
                status=status.HTTP_403_FORBIDDEN,
            )

    clear_login_failures(ip_address, username)
    login(request, user)
    register_login_session(request, user)

    if not owner:
        profile.refresh_from_db()
        if profile.is_suspended:
            logout(request)
            return Response(
                {"detail": "Account suspended due to suspicious activity. Contact the platform owner."},
                status=status.HTTP_403_FORBIDDEN,
            )

    return Response(_serialize_auth_user(user))


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def auth_logout(request):
    user = request.user
    profile = get_user_profile(user)
    ip_address = get_client_ip(request)
    user_agent = get_user_agent(request)
    session_key = request.session.session_key

    if session_key:
        UserSession.objects.filter(session_key=session_key, revoked_at__isnull=True).update(
            revoked_at=timezone.now(),
            revoked_reason="User logged out",
        )

    log_audit_event(
        SecurityAuditLog.EVENT_LOGOUT,
        "User logged out.",
        actor=user,
        target_user=user,
        target_company=profile.company if profile else None,
        ip_address=ip_address,
        user_agent=user_agent,
    )
    logout(request)
    return Response({"detail": "Signed out."})


@api_view(["GET"])
@permission_classes([IsActiveCompanyAccount])
def auth_me(request):
    return Response(_serialize_auth_user(request.user))


@require_csrf
@api_view(["POST"])
@permission_classes([permissions.AllowAny])
def accept_invite(request):
    serializer = AcceptInviteSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data

    ip_address = get_client_ip(request)
    user_agent = get_user_agent(request)
    invite = (
        StaffInvite.objects.select_related("company")
        .filter(token_hash=hash_token(data["token"]))
        .first()
    )
    now = timezone.now()
    if (
        invite is None
        or invite.accepted_at is not None
        or invite.revoked_at is not None
        or invite.expires_at <= now
    ):
        return Response(
            {"detail": "This invitation link is invalid or has expired."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    if invite.company.is_suspended:
        return Response(
            {"detail": "This company is currently suspended. Contact the platform owner."},
            status=status.HTTP_403_FORBIDDEN,
        )

    with transaction.atomic():
        user = User.objects.create_user(
            username=data["username"],
            email=invite.email,
            password=data["password"],
            is_staff=False,
            is_superuser=False,
        )
        AccountProfile.objects.create(
            user=user,
            company=invite.company,
            role=invite.role,
            full_name=(data.get("full_name") or invite.full_name or "").strip(),
        )
        invite.accepted_at = now
        invite.save(update_fields=["accepted_at"])
        log_audit_event(
            SecurityAuditLog.EVENT_INVITE_ACCEPTED,
            f"Staff account '{user.username}' activated via owner invite.",
            actor=user,
            target_user=user,
            target_company=invite.company,
            ip_address=ip_address,
            user_agent=user_agent,
            metadata={"role": invite.role, "invite_id": invite.id},
        )

    return Response(
        {"detail": "Account created. You can now sign in.", "username": user.username},
        status=status.HTTP_201_CREATED,
    )


@require_csrf
@api_view(["POST"])
@permission_classes([permissions.AllowAny])
def owner_recovery(request):
    """Break-glass owner recovery endpoint, active only when OWNER_RECOVERY_KEY_HASH is set."""
    recovery_hash = getattr(settings, "OWNER_RECOVERY_KEY_HASH", "")
    if not recovery_hash:
        return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)

    ip_address = get_client_ip(request)
    user_agent = get_user_agent(request)
    cache_key = f"owner_recovery:ip:{ip_address or 'unknown'}"
    attempts = cache.get(cache_key, 0)
    if attempts >= 3:
        return Response(
            {"detail": "Too many recovery attempts. Wait 5 minutes or use CLI manage.py reset_owner_access."},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )

    username = (request.data.get("username") or "").strip()
    recovery_key = request.data.get("recovery_key") or ""
    new_password = request.data.get("new_password") or ""

    owner = User.objects.filter(username=username).first()
    if owner is None or not is_platform_owner(owner) or not check_password(recovery_key, recovery_hash):
        cache.set(cache_key, attempts + 1, timeout=300)
        log_audit_event(
            SecurityAuditLog.EVENT_LOGIN_FAILED,
            "Failed break-glass owner recovery attempt.",
            actor_label=username or "anonymous",
            target_username=username,
            ip_address=ip_address,
            user_agent=user_agent,
            metadata={"recovery_attempt": True},
        )
        return Response({"detail": "Invalid recovery credentials."}, status=status.HTTP_403_FORBIDDEN)

    try:
        validate_password(new_password, user=owner)
    except DjangoValidationError as exc:
        return Response({"new_password": list(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)

    owner.set_password(new_password)
    owner.is_active = True
    owner.is_superuser = True
    owner.is_staff = True
    owner.save(update_fields=["password", "is_active", "is_superuser", "is_staff"])

    profile = get_user_profile(owner)
    if profile:
        profile.role = AccountProfile.ROLE_PLATFORM_OWNER
        profile.is_suspended = False
        profile.suspended_at = None
        profile.suspended_reason = ""
        profile.save()

    revoke_user_sessions(
        owner,
        reason="Owner recovery executed; rotated existing sessions.",
        actor=owner,
        ip_address=ip_address,
        user_agent=user_agent,
    )
    log_audit_event(
        SecurityAuditLog.EVENT_OWNER_RECOVERY,
        "Owner access recovered via break-glass recovery key.",
        actor=owner,
        target_user=owner,
        target_company=profile.company if profile else None,
        ip_address=ip_address,
        user_agent=user_agent,
    )
    cache.delete(cache_key)
    return Response({"detail": "Owner password updated and prior sessions revoked."})


class CompanySelfProfileView(APIView):
    """Read-only view of the signed-in user's own company profile."""

    permission_classes = [IsActiveCompanyAccount]

    def get(self, request):
        profile = get_user_profile(request.user)
        company = profile.company if profile else None
        if company is None and is_platform_owner(request.user):
            company = get_or_create_owner_company()
        if company is None:
            return Response({"detail": "No company assigned."}, status=status.HTTP_404_NOT_FOUND)
        return Response(CompanyPublicSerializer(company).data)


class ProposalViewSet(viewsets.ModelViewSet):
    serializer_class = ProposalSerializer
    permission_classes = [IsActiveCompanyAccount, IsProposalCompanyMember]

    def _scoped_queryset(self, *, include_deleted: bool = False):
        user = self.request.user
        base = Proposal.objects.select_related("company", "created_by")
        if not include_deleted:
            base = base.filter(is_deleted=False)
        if is_platform_owner(user):
            company_filter = self.request.query_params.get("company")
            if company_filter:
                return base.filter(company_id=company_filter)
            return base

        profile = get_user_profile(user)
        if profile is None or profile.company_id is None:
            return base.none()
        return base.filter(company_id=profile.company_id)

    def get_queryset(self):
        include_deleted = self.action in {"restore", "permanent_delete"}
        return self._scoped_queryset(include_deleted=include_deleted).order_by("-created_at")

    def perform_create(self, serializer):
        user = self.request.user
        profile = get_user_profile(user)
        if is_platform_owner(user):
            requested_company_id = self.request.data.get("company")
            if requested_company_id:
                company = Company.objects.filter(pk=requested_company_id).first()
                if company is None:
                    raise serializers.ValidationError({"company": "Selected company does not exist."})
            elif profile and profile.company:
                company = profile.company
            else:
                company = get_or_create_owner_company()
        else:
            # Strict company boundary: client users can never assign another company.
            company = profile.company

        serializer.save(company=company, created_by=user)

    # Once the customer has signed, the agreement content is frozen so the
    # signature always matches what was shown. Only link settings can change.
    SIGNED_EDITABLE_FIELDS = {"share_token", "share_enabled"}

    def update(self, request, *args, **kwargs):
        proposal = self.get_object()
        if get_signature(proposal) is not None:
            changed = set(request.data.keys()) if hasattr(request.data, "keys") else set()
            if changed - self.SIGNED_EDITABLE_FIELDS:
                return Response(
                    {
                        "detail": (
                            "This proposal has been signed by the customer and can no longer be changed. "
                            "Create a new proposal if the system or price needs to change."
                        )
                    },
                    status=status.HTTP_409_CONFLICT,
                )
        return super().update(request, *args, **kwargs)

    def perform_destroy(self, instance):
        instance.is_deleted = True
        instance.deleted_at = timezone.now()
        instance.share_enabled = False
        instance.save(update_fields=["is_deleted", "deleted_at", "share_enabled", "updated_at"])

    @action(detail=False, methods=["get"], url_path="bin")
    def bin(self, request):
        deleted_qs = self._scoped_queryset(include_deleted=True).filter(is_deleted=True).order_by("-deleted_at")
        return Response(ProposalSerializer(deleted_qs, many=True).data)

    @action(detail=True, methods=["post"], url_path="restore")
    def restore(self, request, pk=None):
        proposal = self.get_object()
        proposal.is_deleted = False
        proposal.deleted_at = None
        proposal.share_enabled = True
        proposal.save(update_fields=["is_deleted", "deleted_at", "share_enabled", "updated_at"])
        return Response(ProposalSerializer(proposal).data)

    @action(detail=True, methods=["delete"], url_path="permanent")
    def permanent_delete(self, request, pk=None):
        proposal = self.get_object()
        if not proposal.is_deleted:
            return Response(
                {"detail": "Move the proposal to the Bin before deleting permanently."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        proposal.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"], url_path="rotate-share-token")
    def rotate_share_token(self, request, pk=None):
        proposal = self.get_object()
        proposal.share_token = secrets.token_urlsafe(32)
        proposal.share_enabled = True
        proposal.save(update_fields=["share_token", "share_enabled", "updated_at"])
        return Response(ProposalSerializer(proposal).data)

    @action(detail=True, methods=["post"], url_path="send-email")
    def send_email(self, request, pk=None):
        proposal = self.get_object()
        if not proposal.customer_email:
            return Response(
                {"detail": "Customer email is required to send this proposal."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if (
            settings.EMAIL_BACKEND == "django.core.mail.backends.smtp.EmailBackend"
            and not _https_email_provider()
            and (not settings.EMAIL_HOST_USER or not settings.EMAIL_HOST_PASSWORD)
        ):
            return Response(
                {
                    "detail": (
                        "Gmail App Password is not configured yet. Add EMAIL_HOST_PASSWORD "
                        "for alignsolarau@gmail.com in backend/.env and restart the backend server."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        update_fields = []
        if not proposal.share_token:
            proposal.share_token = secrets.token_urlsafe(32)
            update_fields.append("share_token")
        if not proposal.share_enabled:
            proposal.share_enabled = True
            update_fields.append("share_enabled")

        base_url = _frontend_base_url(request)
        proposal_url = f"{base_url}/p/{proposal.share_token}"

        subject, body = _build_proposal_email(proposal, proposal_url)
        reply_to = [proposal.company.contact_email] if proposal.company and proposal.company.contact_email else None
        message = EmailMessage(
            subject=subject,
            body=body,
            from_email=settings.DEFAULT_FROM_EMAIL,
            to=[proposal.customer_email],
            reply_to=reply_to,
        )

        previous_status = proposal.status
        if proposal.status == "draft":
            proposal.status = "sent"
            update_fields.append("status")
        proposal.email_status = Proposal.EMAIL_SENDING
        proposal.email_error = ""
        update_fields += ["email_status", "email_error", "updated_at"]
        proposal.save(update_fields=update_fields)

        if getattr(settings, "EMAIL_ASYNC", True):
            # Gmail SMTP (connect, TLS, login, send) takes several seconds, so it
            # runs after the response; the result is saved on the proposal.
            transaction.on_commit(
                lambda: threading.Thread(
                    target=_deliver_proposal_email,
                    args=(proposal.id, message, previous_status),
                    name=f"proposal-email-{proposal.id}",
                    daemon=True,
                ).start()
            )
            return Response({
                "detail": f"Sending proposal to {proposal.customer_email}…",
                "proposal": ProposalSerializer(proposal).data,
            })

        _deliver_proposal_email(proposal.id, message, previous_status, close_connections=False)
        proposal.refresh_from_db()
        if proposal.email_status == Proposal.EMAIL_FAILED:
            return Response(
                {"detail": proposal.email_error, "proposal": ProposalSerializer(proposal).data},
                status=status.HTTP_502_BAD_GATEWAY,
            )
        return Response({
            "detail": f"Proposal emailed to {proposal.customer_email}.",
            "proposal": ProposalSerializer(proposal).data,
        })

    @action(detail=True, methods=["get", "post"], url_path="pdf")
    def download_pdf(self, request, pk=None):
        proposal = self.get_object()
        data = ProposalSerializer(proposal).data
        if request.method == "POST" and isinstance(request.data, dict) and request.data:
            data = {**data, **request.data, "id": proposal.id, "status": proposal.status}
        base_url = _frontend_base_url(request)
        token = data.get("share_token") or proposal.share_token
        proposal_url = f"{base_url}/p/{token}" if token else ""
        pdf_bytes = render_proposal_pdf(data, company=data.get("company_profile"), proposal_url=proposal_url)
        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = f'attachment; filename="AlignSolar-Proposal-{proposal.id}.pdf"'
        return response

    @action(detail=False, methods=["post"], url_path="preview-pdf")
    def preview_pdf(self, request):
        profile = get_user_profile(request.user)
        company = profile.company if profile else None
        if company is None and is_platform_owner(request.user):
            company = get_or_create_owner_company()
        company_data = CompanyPublicSerializer(company).data if company else None
        payload = request.data if isinstance(request.data, dict) else {}
        pdf_bytes = render_proposal_pdf(payload, company=company_data)
        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = 'attachment; filename="AlignSolar-Proposal-Draft.pdf"'
        return response


def _https_email_provider() -> str | None:
    if getattr(settings, "BREVO_API_KEY", ""):
        return "brevo"
    if getattr(settings, "RESEND_API_KEY", ""):
        return "resend"
    return None


def _send_via_https_api(message: EmailMessage) -> None:
    provider = _https_email_provider()
    timeout = getattr(settings, "EMAIL_TIMEOUT", 15)
    from_name, from_addr = email.utils.parseaddr(message.from_email or settings.DEFAULT_FROM_EMAIL)
    from_addr = from_addr or settings.EMAIL_HOST_USER or "noreply@alignsolar.local"

    if provider == "brevo":
        payload = {
            "sender": {"email": from_addr, **({"name": from_name} if from_name else {})},
            "to": [{"email": addr} for addr in message.to],
            "subject": message.subject,
            "textContent": message.body,
        }
        if message.reply_to:
            payload["replyTo"] = {"email": message.reply_to[0]}
        req = urllib.request.Request(
            "https://api.brevo.com/v3/smtp/email",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "api-key": settings.BREVO_API_KEY,
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
            method="POST",
        )
    elif provider == "resend":
        payload = {
            "from": message.from_email or from_addr,
            "to": list(message.to),
            "subject": message.subject,
            "text": message.body,
        }
        if message.reply_to:
            payload["reply_to"] = message.reply_to[0]
        req = urllib.request.Request(
            "https://api.resend.com/emails",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {settings.RESEND_API_KEY}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
            method="POST",
        )
    else:
        raise RuntimeError("No HTTPS email provider configured.")

    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status >= 400:
                raise OSError(f"Email API returned HTTP {resp.status}")
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")[:240]
        raise OSError(f"{provider.title()} email API error (HTTP {exc.code}): {body}") from exc


def _smtp_error_message(exc: Exception) -> str:
    if isinstance(exc, smtplib.SMTPAuthenticationError):
        return (
            f"Gmail rejected the credentials for {settings.EMAIL_HOST_USER}. "
            "Make sure 2-Step Verification is enabled on that exact account and "
            "EMAIL_HOST_PASSWORD in backend/.env is its 16-character App Password."
        )
    if getattr(exc, "errno", None) == 101 or "Network is unreachable" in str(exc):
        return (
            "Outbound SMTP is unreachable on this server (Render Free instances block SMTP ports). "
            "Add BREVO_API_KEY or RESEND_API_KEY in Render Environment to send emails over HTTPS."
        )
    detail = f"Could not send email via Gmail SMTP: {exc}"
    if isinstance(exc, smtplib.SMTPServerDisconnected):
        detail += (
            f" — Gmail likely rejected the App Password for {settings.EMAIL_HOST_USER}. "
            f"Verify the App Password in backend/.env was generated while signed into {settings.EMAIL_HOST_USER}."
        )
    return detail


def _deliver_proposal_email(proposal_id: int, message: EmailMessage, previous_status: str, *, close_connections=True):
    """Send the email and record the outcome on the proposal (runs in a background thread)."""
    try:
        try:
            if (
                settings.EMAIL_BACKEND == "django.core.mail.backends.smtp.EmailBackend"
                and _https_email_provider()
            ):
                _send_via_https_api(message)
            else:
                message.send(fail_silently=False)
        except (smtplib.SMTPException, OSError) as exc:
            error = _smtp_error_message(exc)
            logger.warning("Proposal %s email failed: %s", proposal_id, error)
            fields = {"email_status": Proposal.EMAIL_FAILED, "email_error": error, "updated_at": timezone.now()}
            qs = Proposal.objects.filter(pk=proposal_id)
            # Undo the automatic draft -> sent change, since the customer never got it.
            if previous_status == "draft":
                qs.filter(status="sent").update(status="draft")
            qs.update(**fields)
            return
        Proposal.objects.filter(pk=proposal_id).update(
            email_status=Proposal.EMAIL_SENT,
            email_error="",
            email_sent_at=timezone.now(),
            updated_at=timezone.now(),
        )
    except Exception:  # never let a background thread die silently
        logger.exception("Unexpected error sending proposal %s email", proposal_id)
        Proposal.objects.filter(pk=proposal_id).update(
            email_status=Proposal.EMAIL_FAILED,
            email_error="Unexpected error while sending the email. Please try again.",
        )
    finally:
        if close_connections:
            close_old_connections()


def _build_proposal_email(proposal: Proposal, proposal_url: str) -> tuple[str, str]:
    company = proposal.company
    company_name = company.name if company else "AlignSolar"
    lines = [
        f"Hi {proposal.customer_name},",
        "",
        f"Here is your solar proposal link from {company_name}:",
        proposal_url,
        "",
        "Kindly open the link to review your proposal and accept your agreement.",
        "",
        "Best regards,",
        company_name,
    ]
    subject = f"Your Solar Proposal from {company_name} (#{proposal.id})"
    return subject, "\n".join(lines)


def _frontend_base_url(request) -> str:
    """Base URL for links sent to customers (email, PDF, Stripe return).

    FRONTEND_BASE_URL wins when set, because the staff member's own browser
    address (often http://localhost:5173) does not work on a customer's phone.
    """
    configured = (getattr(settings, "FRONTEND_BASE_URL", "") or "").strip().rstrip("/")
    if configured:
        return configured
    origin = (request.META.get("HTTP_ORIGIN") or "").rstrip("/")
    trusted = {item.rstrip("/") for item in getattr(settings, "CSRF_TRUSTED_ORIGINS", [])}
    return origin if origin in trusted else "http://localhost:5173"


def _public_rate_limited(scope: str, token: str, request, *, limit: int, window_seconds: int) -> bool:
    """Small per-link, per-IP limiter for public write endpoints."""
    key = f"public-rl:{scope}:{hash_token(token)[:24]}:{get_client_ip(request) or 'unknown'}"
    if cache.add(key, 1, timeout=window_seconds):
        return False
    try:
        count = cache.incr(key)
    except ValueError:
        cache.set(key, 1, timeout=window_seconds)
        return False
    return count > limit


_LINK_INVALID = {"detail": "Proposal link is invalid or no longer active."}
_TOO_MANY = {"detail": "Too many attempts. Please wait a few minutes and try again."}


def _get_public_proposal(token: str):
    return (
        Proposal.objects.select_related("company")
        .filter(
            share_token=token,
            share_enabled=True,
            is_deleted=False,
            company__is_suspended=False,
        )
        .first()
    )


class PublicCustomerProposalView(APIView):
    """Isolated read-only proposal endpoint for end customers via private share token."""

    permission_classes = [permissions.AllowAny]

    def get(self, request, token):
        proposal = _get_public_proposal(token)
        if proposal is None:
            return Response(
                {"detail": "Proposal link is invalid or no longer active."},
                status=status.HTTP_404_NOT_FOUND,
            )
        return Response(PublicCustomerProposalSerializer(proposal).data)


class PublicSignatureSerializer(serializers.Serializer):
    signer_name = serializers.CharField(min_length=2, max_length=160, trim_whitespace=True)
    accepted_terms = serializers.BooleanField()
    strokes = serializers.JSONField()

    def validate_accepted_terms(self, value):
        if value is not True:
            raise serializers.ValidationError("Please tick the box to confirm you agree to the terms.")
        return value

    def validate_strokes(self, value):
        try:
            return clean_signature_strokes(value)
        except ValueError as exc:
            raise serializers.ValidationError(str(exc)) from exc


class PublicCustomerProposalAcceptView(APIView):
    """Customer signs and accepts the agreement via the private share token."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def post(self, request, token):
        proposal = _get_public_proposal(token)
        if proposal is None:
            return Response(_LINK_INVALID, status=status.HTTP_404_NOT_FOUND)
        delivery_mode = (proposal.system_details or {}).get("delivery_mode") or "agreement"
        if delivery_mode == "estimate":
            return Response(
                {"detail": "This proposal is a simple estimate and does not support online acceptance."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if _public_rate_limited("sign", token, request, limit=10, window_seconds=3600):
            return Response(_TOO_MANY, status=status.HTTP_429_TOO_MANY_REQUESTS)
        if get_signature(proposal) is not None:
            return Response({"detail": "This agreement has already been signed."}, status=status.HTTP_409_CONFLICT)

        serializer = PublicSignatureSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        ip_address = get_client_ip(request)
        user_agent = get_user_agent(request)

        with transaction.atomic():
            locked = Proposal.objects.select_for_update().get(pk=proposal.pk)
            if ProposalSignature.objects.filter(proposal=locked).exists():
                return Response({"detail": "This agreement has already been signed."}, status=status.HTTP_409_CONFLICT)
            signature = ProposalSignature.objects.create(
                proposal=locked,
                signer_name=data["signer_name"],
                strokes=data["strokes"],
                accepted_terms=True,
                document_hash=proposal_document_hash(locked),
                ip_address=ip_address,
                user_agent=user_agent,
            )
            if locked.status != "accepted":
                locked.status = "accepted"
                locked.save(update_fields=["status", "updated_at"])
            log_audit_event(
                SecurityAuditLog.EVENT_PROPOSAL_SIGNED,
                f"{signature.signer_name} signed proposal #{locked.id}.",
                actor_label="customer",
                target_company=locked.company,
                ip_address=ip_address,
                user_agent=user_agent,
                metadata={"proposal_id": locked.id, "document_hash": signature.document_hash},
            )

        return Response(PublicCustomerProposalSerializer(_get_public_proposal(token)).data)


class PublicDepositCheckoutView(APIView):
    """Starts a Stripe Checkout session for the deposit on a signed proposal."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def post(self, request, token):
        proposal = _get_public_proposal(token)
        if proposal is None:
            return Response(_LINK_INVALID, status=status.HTTP_404_NOT_FOUND)
        if not payments.stripe_enabled():
            return Response(
                {"detail": "Online payment is not available. Please contact your installer to pay the deposit."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if get_signature(proposal) is None:
            return Response(
                {"detail": "Please sign the agreement before paying the deposit."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if paid_deposit(proposal) is not None:
            return Response({"detail": "The deposit has already been paid."}, status=status.HTTP_409_CONFLICT)
        amount = deposit_amount(proposal)
        if amount < 1:
            return Response(
                {"detail": "No deposit is due online for this proposal. Please contact your installer."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if _public_rate_limited("checkout", token, request, limit=10, window_seconds=600):
            return Response(_TOO_MANY, status=status.HTTP_429_TOO_MANY_REQUESTS)

        link = f"{_frontend_base_url(request)}/p/{proposal.share_token}"
        company_name = proposal.company.name if proposal.company else "AlignSolar"
        attempt = proposal.deposit_payments.count() + 1
        try:
            session = payments.create_checkout_session(
                amount=amount,
                description=f"Deposit - {company_name} solar proposal AS-{proposal.id:04d}",
                customer_email=proposal.customer_email,
                success_url=f"{link}?deposit=success",
                cancel_url=f"{link}?deposit=cancelled",
                metadata={"proposal_id": str(proposal.id), "company_id": str(proposal.company_id)},
                idempotency_key=f"deposit-{proposal.id}-{attempt}-{payments.to_cents(amount)}",
            )
        except payments.StripeError as exc:
            return Response({"detail": f"Could not start payment: {exc}"}, status=status.HTTP_502_BAD_GATEWAY)

        DepositPayment.objects.get_or_create(
            stripe_session_id=session["id"],
            defaults={
                "proposal": proposal,
                "amount": amount,
                "currency": (session.get("currency") or getattr(settings, "STRIPE_CURRENCY", "aud")).lower(),
            },
        )
        return Response({"checkout_url": session.get("url")})


class PublicDepositRefreshView(APIView):
    """Re-checks pending Stripe sessions, so payment shows even if the webhook is slow or not set up."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def post(self, request, token):
        proposal = _get_public_proposal(token)
        if proposal is None:
            return Response(_LINK_INVALID, status=status.HTTP_404_NOT_FOUND)
        if payments.stripe_enabled() and paid_deposit(proposal) is None:
            if _public_rate_limited("refresh", token, request, limit=30, window_seconds=600):
                return Response(_TOO_MANY, status=status.HTTP_429_TOO_MANY_REQUESTS)
            pending = proposal.deposit_payments.filter(status=DepositPayment.STATUS_PENDING)[:5]
            for payment in pending:
                try:
                    session = payments.retrieve_checkout_session(payment.stripe_session_id)
                except payments.StripeError:
                    continue
                apply_checkout_session(session, ip_address=get_client_ip(request))
        return Response(PublicCustomerProposalSerializer(_get_public_proposal(token)).data)


@csrf_exempt
@require_POST
def stripe_webhook(request):
    """Stripe calls this when a Checkout session completes or expires."""
    try:
        event = payments.verify_webhook(request.body, request.META.get("HTTP_STRIPE_SIGNATURE", ""))
    except payments.StripeError as exc:
        return JsonResponse({"detail": str(exc)}, status=400)
    if event.get("type") in {
        "checkout.session.completed",
        "checkout.session.async_payment_succeeded",
        "checkout.session.expired",
    }:
        session = (event.get("data") or {}).get("object") or {}
        apply_checkout_session(session)
    return JsonResponse({"received": True})


class PublicCustomerProposalPdfView(APIView):
    """Downloadable PDF of a customer proposal via its private share token."""

    permission_classes = [permissions.AllowAny]

    def get(self, request, token):
        proposal = _get_public_proposal(token)
        if proposal is None:
            return Response(
                {"detail": "Proposal link is invalid or no longer active."},
                status=status.HTTP_404_NOT_FOUND,
            )
        data = dict(PublicCustomerProposalSerializer(proposal).data)
        # The public JSON leaves contact details out, but the customer's own PDF
        # should show the email and phone the proposal was prepared for.
        data["customer_email"] = proposal.customer_email
        data["customer_phone"] = proposal.customer_phone
        proposal_url = f"{_frontend_base_url(request)}/p/{proposal.share_token}"
        pdf_bytes = render_proposal_pdf(data, company=data.get("company_profile"), proposal_url=proposal_url)
        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = f'attachment; filename="AlignSolar-Proposal-{proposal.id}.pdf"'
        return response


class OwnerCompanyViewSet(viewsets.ModelViewSet):
    queryset = Company.objects.all().order_by("-is_owner_company", "name")
    serializer_class = CompanyAdminSerializer
    permission_classes = [IsPlatformOwner]

    def perform_create(self, serializer):
        company = serializer.save()
        log_audit_event(
            SecurityAuditLog.EVENT_COMPANY_CREATED,
            f"Created client company '{company.name}'.",
            actor=self.request.user,
            target_company=company,
            ip_address=get_client_ip(self.request),
            user_agent=get_user_agent(self.request),
        )

    @action(detail=True, methods=["post"])
    def suspend(self, request, pk=None):
        company = self.get_object()
        reason_ser = ReasonSerializer(data=request.data)
        reason_ser.is_valid(raise_exception=True)
        try:
            revoked = suspend_company_account(
                company,
                reason=reason_ser.validated_data["reason"],
                actor=request.user,
                ip_address=get_client_ip(request),
                user_agent=get_user_agent(request),
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"company": CompanyAdminSerializer(company).data, "revoked_sessions": revoked})

    @action(detail=True, methods=["post"])
    def unblock(self, request, pk=None):
        company = self.get_object()
        reason_ser = ReasonSerializer(data=request.data)
        reason_ser.is_valid(raise_exception=True)
        unblock_company_account(
            company,
            reason=reason_ser.validated_data["reason"],
            actor=request.user,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
        )
        return Response({"company": CompanyAdminSerializer(company).data})


class OwnerUserViewSet(viewsets.GenericViewSet):
    queryset = User.objects.select_related("profile", "profile__company").order_by("id")
    serializer_class = OwnerUserSerializer
    permission_classes = [IsPlatformOwner]

    def list(self, request):
        qs = self.get_queryset()
        company_id = request.query_params.get("company")
        if company_id:
            qs = qs.filter(profile__company_id=company_id)
        return Response(OwnerUserSerializer(qs, many=True).data)

    def create(self, request):
        serializer = CreateStaffUserSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        with transaction.atomic():
            user = User.objects.create_user(
                username=data["username"],
                email=data["email"],
                password=data["password"],
                is_staff=False,
                is_superuser=False,
            )
            AccountProfile.objects.create(
                user=user,
                company=data["company"],
                role=data["role"],
                full_name=data["full_name"].strip(),
            )
            log_audit_event(
                SecurityAuditLog.EVENT_STAFF_CREATED,
                f"Created {data['role']} account '{user.username}' for {data['company'].name}.",
                actor=request.user,
                target_user=user,
                target_company=data["company"],
                ip_address=get_client_ip(request),
                user_agent=get_user_agent(request),
                metadata={"role": data["role"]},
            )
        return Response(OwnerUserSerializer(user).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def suspend(self, request, pk=None):
        target = self.get_object()
        reason_ser = ReasonSerializer(data=request.data)
        reason_ser.is_valid(raise_exception=True)
        try:
            suspend_user_account(
                target,
                reason=reason_ser.validated_data["reason"],
                actor=request.user,
                automatic=False,
                ip_address=get_client_ip(request),
                user_agent=get_user_agent(request),
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(OwnerUserSerializer(target).data)

    @action(detail=True, methods=["post"])
    def unblock(self, request, pk=None):
        target = self.get_object()
        reason_ser = ReasonSerializer(data=request.data)
        reason_ser.is_valid(raise_exception=True)
        try:
            unblock_user_account(
                target,
                reason=reason_ser.validated_data["reason"],
                actor=request.user,
                ip_address=get_client_ip(request),
                user_agent=get_user_agent(request),
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(OwnerUserSerializer(target).data)

    @action(detail=True, methods=["post"], url_path="revoke-sessions")
    def revoke_sessions(self, request, pk=None):
        target = self.get_object()
        if is_platform_owner(target) and target.pk != request.user.pk:
            return Response(
                {"detail": "Cannot revoke another owner session."},
                status=status.HTTP_403_FORBIDDEN,
            )
        reason = (request.data.get("reason") or "Session revocation requested by platform owner.").strip()
        revoked = revoke_user_sessions(
            target,
            reason=reason,
            actor=request.user,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            exclude_session_key=request.session.session_key if target.pk == request.user.pk else None,
        )
        return Response({"revoked_sessions": revoked})


class OwnerInviteViewSet(viewsets.GenericViewSet):
    queryset = StaffInvite.objects.select_related("company").order_by("-created_at")
    serializer_class = StaffInviteSerializer
    permission_classes = [IsPlatformOwner]

    def list(self, request):
        return Response(StaffInviteSerializer(self.get_queryset(), many=True).data)

    def create(self, request):
        serializer = CreateStaffInviteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        raw_token = secrets.token_urlsafe(32)
        invite = StaffInvite.objects.create(
            token_hash=hash_token(raw_token),
            company=data["company"],
            email=data["email"],
            full_name=data["full_name"].strip(),
            role=data["role"],
            created_by=request.user,
            expires_at=timezone.now() + timedelta(hours=data["expires_in_hours"]),
        )
        log_audit_event(
            SecurityAuditLog.EVENT_INVITE_CREATED,
            f"Created staff invite for {invite.email} ({invite.company.name}).",
            actor=request.user,
            target_company=invite.company,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            metadata={"invite_id": invite.id, "role": invite.role},
        )
        response_data = StaffInviteSerializer(invite).data
        response_data["invite_token"] = raw_token
        return Response(response_data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def revoke(self, request, pk=None):
        invite = self.get_object()
        invite.revoked_at = timezone.now()
        invite.save(update_fields=["revoked_at"])
        return Response(StaffInviteSerializer(invite).data)


class OwnerSecurityAlertViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = SecurityAlert.objects.select_related("company", "user").order_by("-created_at")
    serializer_class = SecurityAlertSerializer
    permission_classes = [IsPlatformOwner]

    @action(detail=True, methods=["post"])
    def acknowledge(self, request, pk=None):
        alert = self.get_object()
        alert.acknowledged = True
        alert.acknowledged_at = timezone.now()
        alert.save(update_fields=["acknowledged", "acknowledged_at"])
        return Response(SecurityAlertSerializer(alert).data)


class OwnerAuditLogViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = SecurityAuditLog.objects.select_related("target_company", "actor", "target_user").order_by("-created_at")
    serializer_class = SecurityAuditLogSerializer
    permission_classes = [IsPlatformOwner]

    def get_queryset(self):
        qs = super().get_queryset()
        event_type = self.request.query_params.get("event_type")
        company_id = self.request.query_params.get("company")
        if event_type:
            qs = qs.filter(event_type=event_type)
        if company_id:
            qs = qs.filter(target_company_id=company_id)
        return qs[:200]
