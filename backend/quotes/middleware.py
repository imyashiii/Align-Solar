from datetime import timedelta

from django.contrib.auth import logout
from django.http import JsonResponse
from django.utils import timezone

from .models import UserSession
from .security import (
    get_user_profile,
    is_platform_owner,
    record_probe_attempt,
    record_request_burst,
)


class ActiveSessionSecurityMiddleware:
    """Enforce session revocation, account/company suspension, and anomaly checks on API routes."""

    MONITORED_PROBE_PREFIXES = ("/api/quotes/", "/api/owner/", "/api/companies/")

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.path.startswith("/api/") and request.user.is_authenticated:
            blocked = self._enforce_active_session(request)
            if blocked is not None:
                return blocked

        response = self.get_response(request)

        if (
            request.path.startswith(self.MONITORED_PROBE_PREFIXES)
            and request.user.is_authenticated
            and response.status_code in (403, 404)
        ):
            record_probe_attempt(request, request.user, response.status_code)

        return response

    def _enforce_active_session(self, request):
        user = request.user
        session_key = request.session.session_key
        now = timezone.now()

        if not user.is_active:
            logout(request)
            return JsonResponse({"detail": "This account is inactive."}, status=403)

        if session_key:
            tracked = UserSession.objects.filter(session_key=session_key).first()
            if tracked is not None:
                if tracked.revoked_at is not None:
                    logout(request)
                    return JsonResponse(
                        {"detail": "Your session was revoked. Please sign in again."},
                        status=403,
                    )
                if tracked.last_seen_at <= now - timedelta(seconds=60):
                    tracked.save(update_fields=["last_seen_at"])

        if not is_platform_owner(user):
            profile = get_user_profile(user)
            if profile is None or profile.company_id is None:
                logout(request)
                return JsonResponse(
                    {"detail": "Account is not assigned to an active company."},
                    status=403,
                )
            if profile.is_suspended:
                logout(request)
                return JsonResponse(
                    {"detail": "This account is suspended. Contact the platform owner."},
                    status=403,
                )
            if profile.company.is_suspended:
                logout(request)
                return JsonResponse(
                    {"detail": "Your company account is suspended. Contact the platform owner."},
                    status=403,
                )
            if record_request_burst(request, user):
                logout(request)
                return JsonResponse(
                    {"detail": "Account suspended due to suspicious activity. Contact the platform owner."},
                    status=403,
                )

        return None
