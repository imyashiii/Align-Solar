from django.contrib import admin

from .models import (
    AccountProfile,
    Company,
    Proposal,
    SecurityAlert,
    SecurityAuditLog,
    StaffInvite,
    UserSession,
)


@admin.register(Company)
class CompanyAdmin(admin.ModelAdmin):
    list_display = ("name", "is_owner_company", "is_suspended", "contact_email", "state", "created_at")
    list_filter = ("is_owner_company", "is_suspended", "state")
    search_fields = ("name", "contact_email", "abn")


@admin.register(AccountProfile)
class AccountProfileAdmin(admin.ModelAdmin):
    list_display = ("user", "role", "company", "is_suspended", "created_at")
    list_filter = ("role", "is_suspended")
    search_fields = ("user__username", "user__email", "full_name")

    def has_delete_permission(self, request, obj=None):
        if obj is not None and obj.is_platform_owner:
            return False
        return super().has_delete_permission(request, obj)


@admin.register(Proposal)
class ProposalAdmin(admin.ModelAdmin):
    list_display = ("id", "customer_name", "company", "status", "suburb", "state", "created_at")
    list_filter = ("company", "status", "state")
    search_fields = ("customer_name", "customer_email", "installation_address")
    readonly_fields = ("share_token", "created_at", "updated_at")


@admin.register(StaffInvite)
class StaffInviteAdmin(admin.ModelAdmin):
    list_display = ("email", "company", "role", "expires_at", "accepted_at", "revoked_at")
    list_filter = ("role", "company")


@admin.register(UserSession)
class UserSessionAdmin(admin.ModelAdmin):
    list_display = ("user", "company", "ip_address", "created_at", "last_seen_at", "revoked_at")
    list_filter = ("company",)


@admin.register(SecurityAlert)
class SecurityAlertAdmin(admin.ModelAdmin):
    list_display = ("alert_type", "severity", "company", "username_snapshot", "session_count", "acknowledged", "created_at")
    list_filter = ("alert_type", "severity", "acknowledged")


@admin.register(SecurityAuditLog)
class SecurityAuditLogAdmin(admin.ModelAdmin):
    list_display = ("event_type", "actor_label", "target_username", "target_company", "ip_address", "created_at")
    list_filter = ("event_type", "target_company")
    readonly_fields = [field.name for field in SecurityAuditLog._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
