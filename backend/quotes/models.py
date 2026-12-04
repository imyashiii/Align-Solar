import secrets

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models

AU_STATE_CHOICES = [
    ("NSW", "New South Wales"),
    ("VIC", "Victoria"),
    ("QLD", "Queensland"),
    ("WA", "Western Australia"),
    ("SA", "South Australia"),
    ("TAS", "Tasmania"),
    ("ACT", "Australian Capital Territory"),
    ("NT", "Northern Territory"),
]


def generate_share_token():
    """Generate a high-entropy URL-safe token for isolated customer proposal links."""
    return secrets.token_urlsafe(32)


class Company(models.Model):
    """Client solar company profile used for tenant isolation and proposal branding."""

    name = models.CharField(max_length=160, unique=True)
    abn = models.CharField(max_length=20, blank=True)
    contact_name = models.CharField(max_length=160, blank=True)
    contact_email = models.EmailField(blank=True)
    contact_phone = models.CharField(max_length=40, blank=True)
    address = models.CharField(max_length=255, blank=True)
    suburb = models.CharField(max_length=120, blank=True)
    state = models.CharField(max_length=3, choices=AU_STATE_CHOICES, blank=True)
    postcode = models.CharField(max_length=4, blank=True)
    is_owner_company = models.BooleanField(default=False)
    is_suspended = models.BooleanField(default=False)
    suspended_at = models.DateTimeField(null=True, blank=True)
    suspended_reason = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Companies"
        ordering = ["name"]

    def __str__(self):
        return self.name


class AccountProfile(models.Model):
    """Role, company membership, and owner-controlled suspension state for a user."""

    ROLE_PLATFORM_OWNER = "platform_owner"
    ROLE_COMPANY_ADMIN = "company_admin"
    ROLE_STAFF = "staff"

    ROLE_CHOICES = [
        (ROLE_PLATFORM_OWNER, "Platform Owner"),
        (ROLE_COMPANY_ADMIN, "Company Admin"),
        (ROLE_STAFF, "Staff"),
    ]

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="profile",
    )
    company = models.ForeignKey(
        Company,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="members",
    )
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default=ROLE_STAFF)
    full_name = models.CharField(max_length=160, blank=True)
    is_suspended = models.BooleanField(default=False)
    suspended_at = models.DateTimeField(null=True, blank=True)
    suspended_reason = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    @property
    def is_platform_owner(self):
        return self.role == self.ROLE_PLATFORM_OWNER or self.user.is_superuser

    def clean(self):
        if (self.role == self.ROLE_PLATFORM_OWNER or (self.user_id and self.user.is_superuser)) and self.is_suspended:
            raise ValidationError("Platform owner accounts cannot be suspended.")
        if self.role != self.ROLE_PLATFORM_OWNER and not self.company_id:
            raise ValidationError("Client staff and company admin accounts must belong to a company.")

    def save(self, *args, **kwargs):
        # Defense-in-depth: platform owner accounts can never be saved in a suspended state.
        if self.role == self.ROLE_PLATFORM_OWNER or (self.user_id and self.user.is_superuser):
            self.is_suspended = False
            self.suspended_at = None
            self.suspended_reason = ""
        super().save(*args, **kwargs)

    def __str__(self):
        label = self.full_name or self.user.username
        return f"{label} ({self.get_role_display()})"


class StaffInvite(models.Model):
    """Single-use expiring invitation created by the platform owner (no public registration)."""

    INVITE_ROLE_CHOICES = [
        (AccountProfile.ROLE_COMPANY_ADMIN, "Company Admin"),
        (AccountProfile.ROLE_STAFF, "Staff"),
    ]

    token_hash = models.CharField(max_length=64, unique=True)
    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name="invites")
    email = models.EmailField()
    full_name = models.CharField(max_length=160, blank=True)
    role = models.CharField(
        max_length=20,
        choices=INVITE_ROLE_CHOICES,
        default=AccountProfile.ROLE_STAFF,
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="created_invites",
    )
    expires_at = models.DateTimeField()
    accepted_at = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"Invite for {self.email} ({self.company.name})"


class UserSession(models.Model):
    """Tracks authenticated sessions so multi-session warnings and revocations are enforced."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="tracked_sessions",
    )
    company = models.ForeignKey(
        Company,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="sessions",
    )
    session_key = models.CharField(max_length=64, unique=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=512, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_seen_at = models.DateTimeField(auto_now=True)
    expires_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_reason = models.CharField(max_length=255, blank=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user", "revoked_at", "expires_at"]),
        ]

    def __str__(self):
        return f"Session {self.session_key[:8]} for {self.user.username}"


class SecurityAlert(models.Model):
    """Owner-only security warnings (3+ active sessions) and automatic suspension alerts."""

    ALERT_MULTI_SESSION = "multi_session_warning"
    ALERT_AUTO_SUSPEND = "auto_suspend"

    ALERT_TYPE_CHOICES = [
        (ALERT_MULTI_SESSION, "Multiple active sessions warning"),
        (ALERT_AUTO_SUSPEND, "Automatic suspension triggered"),
    ]

    SEVERITY_WARNING = "warning"
    SEVERITY_CRITICAL = "critical"

    SEVERITY_CHOICES = [
        (SEVERITY_WARNING, "Warning"),
        (SEVERITY_CRITICAL, "Critical"),
    ]

    alert_type = models.CharField(max_length=40, choices=ALERT_TYPE_CHOICES)
    severity = models.CharField(max_length=16, choices=SEVERITY_CHOICES, default=SEVERITY_WARNING)
    company = models.ForeignKey(
        Company,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="security_alerts",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="security_alerts",
    )
    username_snapshot = models.CharField(max_length=150, blank=True)
    session_count = models.PositiveIntegerField(null=True, blank=True)
    reason = models.TextField()
    signal_note = models.TextField(blank=True)
    metadata = models.JSONField(default=dict)
    acknowledged = models.BooleanField(default=False)
    acknowledged_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"[{self.severity}] {self.alert_type} — {self.username_snapshot}"


class SecurityAuditLog(models.Model):
    """Append-only audit trail for logins, suspensions, unblocks, and security actions."""

    EVENT_LOGIN_SUCCESS = "login_success"
    EVENT_LOGIN_FAILED = "login_failed"
    EVENT_LOGOUT = "logout"
    EVENT_SESSION_WARNING = "session_warning"
    EVENT_AUTO_SUSPEND = "auto_suspend"
    EVENT_OWNER_SUSPEND = "owner_suspend"
    EVENT_OWNER_UNBLOCK = "owner_unblock"
    EVENT_SESSION_REVOKED = "session_revoked"
    EVENT_OWNER_RECOVERY = "owner_recovery"
    EVENT_COMPANY_CREATED = "company_created"
    EVENT_STAFF_CREATED = "staff_created"
    EVENT_INVITE_CREATED = "invite_created"
    EVENT_INVITE_ACCEPTED = "invite_accepted"
    EVENT_PROPOSAL_SIGNED = "proposal_signed"
    EVENT_DEPOSIT_PAID = "deposit_paid"

    EVENT_CHOICES = [
        (EVENT_LOGIN_SUCCESS, "Login succeeded"),
        (EVENT_LOGIN_FAILED, "Login failed"),
        (EVENT_LOGOUT, "Logout"),
        (EVENT_SESSION_WARNING, "Active session threshold warning"),
        (EVENT_AUTO_SUSPEND, "Automatic account suspension"),
        (EVENT_OWNER_SUSPEND, "Owner suspended account/company"),
        (EVENT_OWNER_UNBLOCK, "Owner unblocked account/company"),
        (EVENT_SESSION_REVOKED, "Active sessions revoked"),
        (EVENT_OWNER_RECOVERY, "Owner recovery executed"),
        (EVENT_COMPANY_CREATED, "Client company created"),
        (EVENT_STAFF_CREATED, "Staff account created"),
        (EVENT_INVITE_CREATED, "Staff invite created"),
        (EVENT_INVITE_ACCEPTED, "Staff invite accepted"),
        (EVENT_PROPOSAL_SIGNED, "Customer signed proposal"),
        (EVENT_DEPOSIT_PAID, "Customer paid deposit"),
    ]

    event_type = models.CharField(max_length=40, choices=EVENT_CHOICES)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="audit_actions",
    )
    actor_label = models.CharField(max_length=150, blank=True)
    target_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="audit_events",
    )
    target_username = models.CharField(max_length=150, blank=True)
    target_company = models.ForeignKey(
        Company,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="audit_logs",
    )
    reason = models.TextField()
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=512, blank=True)
    metadata = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.event_type} ({self.target_username or self.actor_label})"


class Proposal(models.Model):
    STATE_CHOICES = AU_STATE_CHOICES

    STATUS_CHOICES = [
        ("draft", "Draft"),
        ("sent", "Sent"),
        ("accepted", "Accepted"),
    ]

    company = models.ForeignKey(
        Company,
        on_delete=models.PROTECT,
        related_name="proposals",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="proposals",
    )
    share_token = models.CharField(
        max_length=64,
        unique=True,
        default=generate_share_token,
        editable=False,
    )
    share_enabled = models.BooleanField(default=True)

    customer_name = models.CharField(max_length=160)
    customer_email = models.EmailField()
    customer_phone = models.CharField(max_length=40, blank=True)

    installation_address = models.CharField(max_length=255)
    suburb = models.CharField(max_length=120)
    state = models.CharField(max_length=3, choices=STATE_CHOICES, default="NSW")
    postcode = models.CharField(max_length=4)
    monthly_bill = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        null=True,
        blank=True,
    )

    system_details = models.JSONField(default=dict)
    pricing = models.JSONField(default=dict)

    status = models.CharField(
        max_length=12,
        choices=STATUS_CHOICES,
        default="draft",
    )
    is_deleted = models.BooleanField(default=False, db_index=True)
    deleted_at = models.DateTimeField(null=True, blank=True)

    EMAIL_SENDING = "sending"
    EMAIL_SENT = "sent"
    EMAIL_FAILED = "failed"
    EMAIL_STATUS_CHOICES = [
        (EMAIL_SENDING, "Sending"),
        (EMAIL_SENT, "Sent"),
        (EMAIL_FAILED, "Failed"),
    ]
    email_status = models.CharField(max_length=10, choices=EMAIL_STATUS_CHOICES, blank=True)
    email_error = models.TextField(blank=True)
    email_sent_at = models.DateTimeField(null=True, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"Proposal #{self.pk} — {self.customer_name}"


class ProposalSignature(models.Model):
    """Customer e-signature captured on the public proposal page.

    Stores the evidence needed to show who signed what and when: the typed
    name, the drawn signature (as normalised vector strokes), the time, IP,
    browser, and a SHA-256 fingerprint of the proposal content that was shown.
    """

    proposal = models.OneToOneField(Proposal, on_delete=models.CASCADE, related_name="signature")
    signer_name = models.CharField(max_length=160)
    strokes = models.JSONField(default=list)
    accepted_terms = models.BooleanField(default=False)
    document_hash = models.CharField(max_length=64)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=512, blank=True)
    signed_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"Signature by {self.signer_name} on proposal #{self.proposal_id}"


class DepositPayment(models.Model):
    """One Stripe Checkout attempt for a proposal deposit."""

    STATUS_PENDING = "pending"
    STATUS_PAID = "paid"
    STATUS_EXPIRED = "expired"
    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending"),
        (STATUS_PAID, "Paid"),
        (STATUS_EXPIRED, "Expired"),
    ]

    proposal = models.ForeignKey(Proposal, on_delete=models.CASCADE, related_name="deposit_payments")
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    currency = models.CharField(max_length=3, default="aud")
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default=STATUS_PENDING)
    stripe_session_id = models.CharField(max_length=255, unique=True)
    stripe_payment_intent = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    paid_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"Deposit {self.amount} {self.currency} ({self.status}) for proposal #{self.proposal_id}"
