import hashlib
from datetime import timedelta

from django.conf import settings
from django.contrib.sessions.models import Session
from django.core.cache import cache
from django.utils import timezone

from .models import (
    AccountProfile,
    Company,
    SecurityAlert,
    SecurityAuditLog,
    UserSession,
)

SIGNAL_WARNING_NOTE = (
    "Active session counts and IP or device changes are warning signals only "
    "(for example, switching browsers, devices, or mobile networks without logging out) "
    "and do not prove that a specific person shared a password."
)


def hash_token(raw_token: str) -> str:
    """Hash a single-use token before storing or looking it up in the database."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def get_client_ip(request) -> str | None:
    """Return client IP safely without trusting spoofable headers unless configured."""
    if getattr(settings, "TRUST_X_FORWARDED_FOR", False):
        forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
        if forwarded:
            return forwarded.split(",")[0].strip()[:45]
    remote_addr = request.META.get("REMOTE_ADDR")
    return remote_addr[:45] if remote_addr else None


def get_user_agent(request) -> str:
    return (request.META.get("HTTP_USER_AGENT") or "")[:512]


def get_user_profile(user):
    if not user or not user.is_authenticated:
        return None
    try:
        return user.profile
    except AccountProfile.DoesNotExist:
        return None


def is_platform_owner(user) -> bool:
    if not user or not user.is_authenticated:
        return False
    if user.is_superuser:
        return True
    profile = get_user_profile(user)
    return bool(profile and profile.role == AccountProfile.ROLE_PLATFORM_OWNER)


def get_or_create_owner_company() -> Company:
    company = Company.objects.filter(is_owner_company=True).first()
    if company:
        return company
    company, created = Company.objects.get_or_create(
        name="AlignSolar",
        defaults={"is_owner_company": True, "contact_name": "Platform Owner"},
    )
    if not created and not company.is_owner_company:
        company.is_owner_company = True
        company.save(update_fields=["is_owner_company"])
    return company


def log_audit_event(
    event_type: str,
    reason: str,
    *,
    actor=None,
    actor_label: str = "",
    target_user=None,
    target_username: str = "",
    target_company=None,
    ip_address: str | None = None,
    user_agent: str = "",
    metadata: dict | None = None,
) -> SecurityAuditLog:
    resolved_actor = actor if (actor and getattr(actor, "is_authenticated", False)) else None
    resolved_actor_label = actor_label or (resolved_actor.username if resolved_actor else "system")
    resolved_target_username = target_username or (target_user.username if target_user else "")
    return SecurityAuditLog.objects.create(
        event_type=event_type,
        actor=resolved_actor,
        actor_label=resolved_actor_label[:150],
        target_user=target_user,
        target_username=resolved_target_username[:150],
        target_company=target_company,
        reason=reason,
        ip_address=ip_address,
        user_agent=user_agent[:512],
        metadata=metadata or {},
    )


def _prune_window(cache_key: str, window_seconds: int) -> list[float]:
    now_ts = timezone.now().timestamp()
    timestamps = cache.get(cache_key, [])
    cutoff = now_ts - window_seconds
    return [ts for ts in timestamps if ts > cutoff]


def check_login_rate_limit(ip_address: str | None, username: str) -> tuple[bool, int]:
    """Rate-limit repeated failed logins per IP and per (IP, username) without locking out accounts."""
    window = getattr(settings, "LOGIN_RATE_LIMIT_WINDOW", 300)
    ip_limit = getattr(settings, "LOGIN_IP_RATE_LIMIT", 10)
    user_limit = getattr(settings, "LOGIN_USER_RATE_LIMIT", 5)

    ip_key_part = ip_address or "unknown"
    ip_cache_key = f"login_fail:ip:{ip_key_part}"
    ip_attempts = _prune_window(ip_cache_key, window)
    if len(ip_attempts) >= ip_limit:
        retry_after = max(1, int(window - (timezone.now().timestamp() - ip_attempts[0])))
        return False, retry_after

    normalized_user = (username or "").strip().lower()
    if normalized_user:
        user_cache_key = f"login_fail:user:{ip_key_part}:{normalized_user}"
        user_attempts = _prune_window(user_cache_key, window)
        if len(user_attempts) >= user_limit:
            retry_after = max(1, int(window - (timezone.now().timestamp() - user_attempts[0])))
            return False, retry_after

    return True, 0


def record_login_failure(ip_address: str | None, username: str) -> None:
    window = getattr(settings, "LOGIN_RATE_LIMIT_WINDOW", 300)
    now_ts = timezone.now().timestamp()
    ip_key_part = ip_address or "unknown"

    ip_cache_key = f"login_fail:ip:{ip_key_part}"
    ip_attempts = _prune_window(ip_cache_key, window)
    ip_attempts.append(now_ts)
    cache.set(ip_cache_key, ip_attempts, timeout=window)

    normalized_user = (username or "").strip().lower()
    if normalized_user:
        user_cache_key = f"login_fail:user:{ip_key_part}:{normalized_user}"
        user_attempts = _prune_window(user_cache_key, window)
        user_attempts.append(now_ts)
        cache.set(user_cache_key, user_attempts, timeout=window)


def clear_login_failures(ip_address: str | None, username: str) -> None:
    ip_key_part = ip_address or "unknown"
    normalized_user = (username or "").strip().lower()
    if normalized_user:
        cache.delete(f"login_fail:user:{ip_key_part}:{normalized_user}")


def active_sessions_queryset(user):
    now = timezone.now()
    return UserSession.objects.filter(
        user=user,
        revoked_at__isnull=True,
        expires_at__gt=now,
    )


def revoke_user_sessions(
    user,
    *,
    reason: str,
    actor=None,
    actor_label: str = "",
    ip_address: str | None = None,
    user_agent: str = "",
    exclude_session_key: str | None = None,
) -> int:
    """Revoke tracked sessions and delete underlying Django sessions immediately."""
    now = timezone.now()
    qs = UserSession.objects.filter(user=user, revoked_at__isnull=True)
    if exclude_session_key:
        qs = qs.exclude(session_key=exclude_session_key)

    keys = list(qs.values_list("session_key", flat=True))
    if not keys:
        return 0

    qs.update(revoked_at=now, revoked_reason=reason[:255])
    Session.objects.filter(session_key__in=keys).delete()

    profile = get_user_profile(user)
    log_audit_event(
        SecurityAuditLog.EVENT_SESSION_REVOKED,
        reason,
        actor=actor,
        actor_label=actor_label,
        target_user=user,
        target_company=profile.company if profile else None,
        ip_address=ip_address,
        user_agent=user_agent,
        metadata={"revoked_count": len(keys)},
    )
    return len(keys)


def suspend_user_account(
    user,
    *,
    reason: str,
    actor=None,
    automatic: bool = False,
    ip_address: str | None = None,
    user_agent: str = "",
    metadata: dict | None = None,
) -> bool:
    """Suspend a non-owner account and revoke all active sessions. Never suspends platform owners."""
    if is_platform_owner(user):
        if automatic:
            return False
        raise ValueError("Platform owner accounts cannot be suspended.")

    profile = get_user_profile(user)
    if profile is None:
        raise ValueError("Target user has no account profile.")

    now = timezone.now()
    profile.is_suspended = True
    profile.suspended_at = now
    profile.suspended_reason = reason
    profile.save(update_fields=["is_suspended", "suspended_at", "suspended_reason", "updated_at"])

    revoked_count = revoke_user_sessions(
        user,
        reason=reason,
        actor=actor,
        actor_label="system" if automatic else "",
        ip_address=ip_address,
        user_agent=user_agent,
    )

    event_type = (
        SecurityAuditLog.EVENT_AUTO_SUSPEND
        if automatic
        else SecurityAuditLog.EVENT_OWNER_SUSPEND
    )
    event_metadata = dict(metadata or {})
    event_metadata["revoked_sessions"] = revoked_count

    log_audit_event(
        event_type,
        reason,
        actor=actor,
        actor_label="system" if automatic else "",
        target_user=user,
        target_company=profile.company,
        ip_address=ip_address,
        user_agent=user_agent,
        metadata=event_metadata,
    )

    if automatic:
        SecurityAlert.objects.create(
            alert_type=SecurityAlert.ALERT_AUTO_SUSPEND,
            severity=SecurityAlert.SEVERITY_CRITICAL,
            company=profile.company,
            user=user,
            username_snapshot=user.username,
            session_count=revoked_count,
            reason=reason,
            signal_note=(
                "Automated protection suspended this account and revoked its active sessions. "
                "Only the platform owner can review and unblock it."
            ),
            metadata=event_metadata,
        )
    return True


def unblock_user_account(
    user,
    *,
    reason: str,
    actor,
    ip_address: str | None = None,
    user_agent: str = "",
) -> None:
    if not is_platform_owner(actor):
        raise PermissionError("Only the platform owner can unblock accounts.")

    profile = get_user_profile(user)
    if profile is None:
        raise ValueError("Target user has no account profile.")

    profile.is_suspended = False
    profile.suspended_at = None
    profile.suspended_reason = ""
    profile.save(update_fields=["is_suspended", "suspended_at", "suspended_reason", "updated_at"])

    log_audit_event(
        SecurityAuditLog.EVENT_OWNER_UNBLOCK,
        reason,
        actor=actor,
        target_user=user,
        target_company=profile.company,
        ip_address=ip_address,
        user_agent=user_agent,
        metadata={"scope": "user"},
    )


def suspend_company_account(
    company: Company,
    *,
    reason: str,
    actor,
    ip_address: str | None = None,
    user_agent: str = "",
) -> int:
    if not is_platform_owner(actor):
        raise PermissionError("Only the platform owner can suspend client companies.")
    if company.is_owner_company:
        raise ValueError("The platform owner company cannot be suspended.")

    now = timezone.now()
    company.is_suspended = True
    company.suspended_at = now
    company.suspended_reason = reason
    company.save(update_fields=["is_suspended", "suspended_at", "suspended_reason", "updated_at"])

    revoked_total = 0
    for member_profile in company.members.select_related("user").all():
        if not is_platform_owner(member_profile.user):
            revoked_total += revoke_user_sessions(
                member_profile.user,
                reason=f"Company suspended: {reason}",
                actor=actor,
                ip_address=ip_address,
                user_agent=user_agent,
            )

    log_audit_event(
        SecurityAuditLog.EVENT_OWNER_SUSPEND,
        reason,
        actor=actor,
        target_company=company,
        ip_address=ip_address,
        user_agent=user_agent,
        metadata={"scope": "company", "revoked_sessions": revoked_total},
    )
    return revoked_total


def unblock_company_account(
    company: Company,
    *,
    reason: str,
    actor,
    ip_address: str | None = None,
    user_agent: str = "",
) -> None:
    if not is_platform_owner(actor):
        raise PermissionError("Only the platform owner can unblock client companies.")

    company.is_suspended = False
    company.suspended_at = None
    company.suspended_reason = ""
    company.save(update_fields=["is_suspended", "suspended_at", "suspended_reason", "updated_at"])

    log_audit_event(
        SecurityAuditLog.EVENT_OWNER_UNBLOCK,
        reason,
        actor=actor,
        target_company=company,
        ip_address=ip_address,
        user_agent=user_agent,
        metadata={"scope": "company"},
    )


def register_login_session(request, user) -> int:
    """Record active session, log audit event, and emit owner-only warning on >2 active sessions."""
    if not request.session.session_key:
        request.session.save()

    session_key = request.session.session_key
    expires_at = request.session.get_expiry_date() or (
        timezone.now() + timedelta(seconds=settings.SESSION_COOKIE_AGE)
    )
    ip_address = get_client_ip(request)
    user_agent = get_user_agent(request)
    profile = get_user_profile(user)
    company = profile.company if profile else None

    UserSession.objects.update_or_create(
        session_key=session_key,
        defaults={
            "user": user,
            "company": company,
            "ip_address": ip_address,
            "user_agent": user_agent,
            "expires_at": expires_at,
            "revoked_at": None,
            "revoked_reason": "",
        },
    )

    active_qs = active_sessions_queryset(user)
    active_count = active_qs.count()

    log_audit_event(
        SecurityAuditLog.EVENT_LOGIN_SUCCESS,
        f"Authenticated login ({active_count} active session(s)).",
        actor=user,
        target_user=user,
        target_company=company,
        ip_address=ip_address,
        user_agent=user_agent,
        metadata={"active_session_count": active_count},
    )

    # Warning when > 2 active sessions use the same login.
    # For client accounts, treat > 2 active sessions as an owner warning signal,
    # and only auto-suspend on extreme multi-IP concurrency anomalies.
    distinct_ips = {
        ip for ip in active_qs.values_list("ip_address", flat=True) if ip
    }
    extreme_session_threshold = getattr(settings, "SUSPICIOUS_CONCURRENT_SESSIONS", 5)
    extreme_ip_threshold = getattr(settings, "SUSPICIOUS_DISTINCT_IPS", 4)

    if (
        not is_platform_owner(user)
        and active_count >= extreme_session_threshold
        and len(distinct_ips) >= extreme_ip_threshold
    ):
        suspend_user_account(
            user,
            reason=(
                f"Clearly suspicious multi-session anomaly: {active_count} simultaneous active "
                f"sessions across {len(distinct_ips)} distinct IP addresses."
            ),
            automatic=True,
            ip_address=ip_address,
            user_agent=user_agent,
            metadata={
                "active_session_count": active_count,
                "distinct_ip_count": len(distinct_ips),
                "ips": sorted(distinct_ips),
            },
        )
        return active_count

    if active_count > 2:
        company_name = company.name if company else "Platform Owner"
        warning_reason = (
            f"Login '{user.username}' ({company_name}) opened session #{active_count} "
            f"({active_count} active sessions simultaneously)."
        )
        SecurityAlert.objects.create(
            alert_type=SecurityAlert.ALERT_MULTI_SESSION,
            severity=SecurityAlert.SEVERITY_WARNING,
            company=company,
            user=user,
            username_snapshot=user.username,
            session_count=active_count,
            reason=warning_reason,
            signal_note=SIGNAL_WARNING_NOTE,
            metadata={
                "ip_address": ip_address,
                "user_agent": user_agent,
                "distinct_ip_count": len(distinct_ips),
                "is_proof_of_sharing": False,
            },
        )
        log_audit_event(
            SecurityAuditLog.EVENT_SESSION_WARNING,
            warning_reason,
            actor_label="system",
            target_user=user,
            target_company=company,
            ip_address=ip_address,
            user_agent=user_agent,
            metadata={
                "session_count": active_count,
                "is_proof_of_sharing": False,
                "note": SIGNAL_WARNING_NOTE,
            },
        )

    return active_count


def record_request_burst(request, user) -> bool:
    """Detect extreme scraping/request bursts by non-owner accounts. Returns True if suspended."""
    if not user or not user.is_authenticated or is_platform_owner(user):
        return False

    window = getattr(settings, "SUSPICIOUS_BURST_WINDOW", 60)
    threshold = getattr(settings, "SUSPICIOUS_BURST_THRESHOLD", 120)
    cache_key = f"sec:burst:{user.pk}"
    attempts = _prune_window(cache_key, window)
    attempts.append(timezone.now().timestamp())
    cache.set(cache_key, attempts, timeout=window)

    if len(attempts) >= threshold:
        return suspend_user_account(
            user,
            reason=f"Abnormal API request burst ({len(attempts)} requests within {window}s).",
            automatic=True,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            metadata={"request_count": len(attempts), "window_seconds": window},
        )
    return False


def record_probe_attempt(request, user, status_code: int) -> bool:
    """Detect repeated unauthorized/cross-company enumeration probes. Returns True if suspended."""
    if not user or not user.is_authenticated or is_platform_owner(user):
        return False
    if status_code not in (403, 404):
        return False

    window = getattr(settings, "SUSPICIOUS_PROBE_WINDOW", 60)
    threshold = getattr(settings, "SUSPICIOUS_PROBE_THRESHOLD", 5)
    cache_key = f"sec:probe:{user.pk}"
    attempts = _prune_window(cache_key, window)
    attempts.append(timezone.now().timestamp())
    cache.set(cache_key, attempts, timeout=window)

    if len(attempts) >= threshold:
        return suspend_user_account(
            user,
            reason=(
                f"Repeated unauthorized or missing-resource probes ({len(attempts)} "
                f"HTTP {status_code}/403/404 responses within {window}s)."
            ),
            automatic=True,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            metadata={"probe_count": len(attempts), "window_seconds": window, "path": request.path},
        )
    return False
