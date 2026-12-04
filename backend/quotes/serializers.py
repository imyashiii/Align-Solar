import re

from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.utils import timezone
from rest_framework import serializers

from .models import (
    AccountProfile,
    Company,
    Proposal,
    SecurityAlert,
    SecurityAuditLog,
    StaffInvite,
)
from .agreements import deposit_amount, get_signature
from .payments import stripe_enabled
from .security import active_sessions_queryset, is_platform_owner

User = get_user_model()


class CompanyPublicSerializer(serializers.ModelSerializer):
    """Company name and contact details rendered on proposals and customer links."""

    class Meta:
        model = Company
        fields = [
            "id",
            "name",
            "abn",
            "contact_name",
            "contact_email",
            "contact_phone",
            "address",
            "suburb",
            "state",
            "postcode",
        ]


class CompanyAdminSerializer(serializers.ModelSerializer):
    """Owner-only management serializer for client company profiles."""

    member_count = serializers.IntegerField(source="members.count", read_only=True)
    proposal_count = serializers.IntegerField(source="proposals.count", read_only=True)

    class Meta:
        model = Company
        fields = [
            "id",
            "name",
            "abn",
            "contact_name",
            "contact_email",
            "contact_phone",
            "address",
            "suburb",
            "state",
            "postcode",
            "is_owner_company",
            "is_suspended",
            "suspended_at",
            "suspended_reason",
            "member_count",
            "proposal_count",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "is_owner_company",
            "is_suspended",
            "suspended_at",
            "suspended_reason",
            "member_count",
            "proposal_count",
            "created_at",
            "updated_at",
        ]


def signature_data(proposal, *, include_evidence=False):
    signature = get_signature(proposal)
    if signature is None:
        return None
    data = {
        "signer_name": signature.signer_name,
        "signed_at": signature.signed_at,
        "strokes": signature.strokes,
        "document_hash": signature.document_hash,
    }
    if include_evidence:
        data["ip_address"] = signature.ip_address
        data["user_agent"] = signature.user_agent
    return data


def deposit_data(proposal):
    amount = deposit_amount(proposal)
    payments = list(proposal.deposit_payments.all())
    paid = next((p for p in payments if p.status == "paid"), None)
    if paid is not None:
        state = "paid"
    elif amount <= 0:
        state = "not_required"
    elif any(p.status == "pending" for p in payments):
        state = "pending"
    else:
        state = "unpaid"
    return {
        "amount": str(paid.amount if paid else amount),
        "status": state,
        "paid_at": paid.paid_at if paid else None,
        "online_payment_available": stripe_enabled(),
    }


class ProposalSerializer(serializers.ModelSerializer):
    company_profile = CompanyPublicSerializer(source="company", read_only=True)
    created_by_username = serializers.CharField(
        source="created_by.username",
        read_only=True,
        default=None,
    )
    share_token = serializers.CharField(required=False, allow_blank=False, max_length=64)
    signature = serializers.SerializerMethodField()
    deposit = serializers.SerializerMethodField()

    def get_signature(self, obj):
        return signature_data(obj, include_evidence=True)

    def get_deposit(self, obj):
        return deposit_data(obj)

    def validate_share_token(self, value):
        cleaned = re.sub(r"\s+", "-", value.strip())
        if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", cleaned):
            raise serializers.ValidationError(
                "Customer link slug must be 4–64 characters using letters, numbers, '-' or '_'."
            )
        qs = Proposal.objects.filter(share_token=cleaned)
        if self.instance is not None:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("This customer link is already used by another proposal.")
        return cleaned

    class Meta:
        model = Proposal
        fields = [
            "id",
            "company",
            "company_profile",
            "created_by_username",
            "share_token",
            "share_enabled",
            "customer_name",
            "customer_email",
            "customer_phone",
            "installation_address",
            "suburb",
            "state",
            "postcode",
            "monthly_bill",
            "system_details",
            "pricing",
            "status",
            "signature",
            "deposit",
            "email_status",
            "email_error",
            "email_sent_at",
            "is_deleted",
            "deleted_at",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "company",
            "company_profile",
            "created_by_username",
            "is_deleted",
            "deleted_at",
            "email_status",
            "email_error",
            "email_sent_at",
            "created_at",
            "updated_at",
        ]
        extra_kwargs = {
            "customer_phone": {"required": True, "allow_blank": False},
        }


class PublicCustomerProposalSerializer(serializers.ModelSerializer):
    """Customer-only view of a single proposal via its private share token."""

    company_profile = CompanyPublicSerializer(source="company", read_only=True)
    system_details = serializers.SerializerMethodField()
    pricing = serializers.SerializerMethodField()
    signature = serializers.SerializerMethodField()
    deposit = serializers.SerializerMethodField()

    class Meta:
        model = Proposal
        fields = [
            "id",
            "company_profile",
            "customer_name",
            "installation_address",
            "suburb",
            "state",
            "postcode",
            "monthly_bill",
            "system_details",
            "pricing",
            "status",
            "signature",
            "deposit",
            "created_at",
        ]

    def get_signature(self, obj):
        return signature_data(obj)

    def get_deposit(self, obj):
        return deposit_data(obj)

    def get_system_details(self, obj):
        details = dict(obj.system_details or {})
        details.pop("internal_note", None)
        return details

    def get_pricing(self, obj):
        pricing = dict(obj.pricing or {})
        pricing.pop("commission", None)
        return pricing


class OwnerUserSerializer(serializers.ModelSerializer):
    role = serializers.CharField(source="profile.role", read_only=True, default=None)
    full_name = serializers.CharField(source="profile.full_name", read_only=True, default="")
    company = serializers.IntegerField(source="profile.company_id", read_only=True, default=None)
    company_name = serializers.CharField(source="profile.company.name", read_only=True, default=None)
    is_suspended = serializers.BooleanField(source="profile.is_suspended", read_only=True, default=False)
    suspended_at = serializers.DateTimeField(source="profile.suspended_at", read_only=True, default=None)
    suspended_reason = serializers.CharField(source="profile.suspended_reason", read_only=True, default="")
    is_platform_owner = serializers.SerializerMethodField()
    active_session_count = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id",
            "username",
            "email",
            "full_name",
            "role",
            "is_platform_owner",
            "company",
            "company_name",
            "is_active",
            "is_suspended",
            "suspended_at",
            "suspended_reason",
            "active_session_count",
            "last_login",
            "date_joined",
        ]

    def get_is_platform_owner(self, obj):
        return is_platform_owner(obj)

    def get_active_session_count(self, obj):
        return active_sessions_queryset(obj).count()


class CreateStaffUserSerializer(serializers.Serializer):
    username = serializers.CharField(max_length=150)
    email = serializers.EmailField()
    full_name = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")
    company = serializers.PrimaryKeyRelatedField(queryset=Company.objects.all())
    role = serializers.ChoiceField(
        choices=[AccountProfile.ROLE_COMPANY_ADMIN, AccountProfile.ROLE_STAFF],
        default=AccountProfile.ROLE_STAFF,
    )
    password = serializers.CharField(write_only=True, min_length=8)

    def validate_username(self, value):
        cleaned = value.strip()
        if not cleaned:
            raise serializers.ValidationError("Username is required.")
        if User.objects.filter(username__iexact=cleaned).exists():
            raise serializers.ValidationError("A user with this username already exists.")
        return cleaned

    def validate_password(self, value):
        validate_password(value)
        return value


class StaffInviteSerializer(serializers.ModelSerializer):
    company_name = serializers.CharField(source="company.name", read_only=True)
    is_active = serializers.SerializerMethodField()

    class Meta:
        model = StaffInvite
        fields = [
            "id",
            "company",
            "company_name",
            "email",
            "full_name",
            "role",
            "expires_at",
            "accepted_at",
            "revoked_at",
            "is_active",
            "created_at",
        ]

    def get_is_active(self, obj):
        return (
            obj.accepted_at is None
            and obj.revoked_at is None
            and obj.expires_at > timezone.now()
        )


class CreateStaffInviteSerializer(serializers.Serializer):
    company = serializers.PrimaryKeyRelatedField(queryset=Company.objects.all())
    email = serializers.EmailField()
    full_name = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")
    role = serializers.ChoiceField(
        choices=[AccountProfile.ROLE_COMPANY_ADMIN, AccountProfile.ROLE_STAFF],
        default=AccountProfile.ROLE_STAFF,
    )
    expires_in_hours = serializers.IntegerField(min_value=1, max_value=336, default=72)


class AcceptInviteSerializer(serializers.Serializer):
    token = serializers.CharField(max_length=128)
    username = serializers.CharField(max_length=150)
    full_name = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")
    password = serializers.CharField(write_only=True, min_length=8)

    def validate_username(self, value):
        cleaned = value.strip()
        if not cleaned:
            raise serializers.ValidationError("Username is required.")
        if User.objects.filter(username__iexact=cleaned).exists():
            raise serializers.ValidationError("This username is already taken.")
        return cleaned

    def validate_password(self, value):
        validate_password(value)
        return value


class SecurityAlertSerializer(serializers.ModelSerializer):
    company_name = serializers.CharField(source="company.name", read_only=True, default=None)

    class Meta:
        model = SecurityAlert
        fields = [
            "id",
            "alert_type",
            "severity",
            "company",
            "company_name",
            "user",
            "username_snapshot",
            "session_count",
            "reason",
            "signal_note",
            "metadata",
            "acknowledged",
            "acknowledged_at",
            "created_at",
        ]


class SecurityAuditLogSerializer(serializers.ModelSerializer):
    target_company_name = serializers.CharField(
        source="target_company.name",
        read_only=True,
        default=None,
    )

    class Meta:
        model = SecurityAuditLog
        fields = [
            "id",
            "event_type",
            "actor_label",
            "target_username",
            "target_company",
            "target_company_name",
            "reason",
            "ip_address",
            "user_agent",
            "metadata",
            "created_at",
        ]


class ReasonSerializer(serializers.Serializer):
    reason = serializers.CharField(min_length=3, max_length=500)

    def validate_reason(self, value):
        cleaned = value.strip()
        if len(cleaned) < 3:
            raise serializers.ValidationError("Provide a brief reason (at least 3 characters).")
        return cleaned
