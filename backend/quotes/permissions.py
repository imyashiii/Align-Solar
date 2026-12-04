from rest_framework import permissions

from .security import get_user_profile, is_platform_owner


class IsActiveCompanyAccount(permissions.BasePermission):
    """Require an authenticated user whose account and company are not suspended."""

    message = "Your account or company is currently suspended. Contact the platform owner."

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated or not user.is_active:
            return False
        if is_platform_owner(user):
            return True

        profile = get_user_profile(user)
        if profile is None or profile.company_id is None:
            return False
        if profile.is_suspended or profile.company.is_suspended:
            return False
        return True


class IsPlatformOwner(permissions.BasePermission):
    """Restrict access strictly to the permanent platform owner account."""

    message = "Only the platform owner can perform this action."

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_active and is_platform_owner(request.user))


class IsProposalCompanyMember(permissions.BasePermission):
    """Enforce strict company boundary on individual proposal objects."""

    def has_object_permission(self, request, view, obj):
        if is_platform_owner(request.user):
            return True
        profile = get_user_profile(request.user)
        return bool(profile and profile.company_id and obj.company_id == profile.company_id)
