import uuid
from django.conf import settings
from django.db import models
from django.db.models import Q

class CryptoDevice(models.Model):
    """
    Per-device public cryptographic identity for E2EE.
    Private keys never leave the client device.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="crypto_devices",
    )
    device_name = models.CharField(max_length=120, default="Web Browser")
    platform = models.CharField(max_length=64, blank=True)
    browser = models.CharField(max_length=64, blank=True)
    # Public keys stored as JSON JWK or Base64 SPKI strings
    identity_public_key = models.JSONField()
    signing_public_key = models.JSONField()
    fingerprint = models.CharField(max_length=128)
    is_verified = models.BooleanField(default=True)
    is_active = models.BooleanField(default=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    last_seen_at = models.DateTimeField(auto_now=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(fields=["user", "is_active", "-created_at"]),
        ]

    def __str__(self):
        return f"CryptoDevice({self.id}, user={self.user_id}, active={self.is_active})"

class SignedPreKey(models.Model):
    device = models.ForeignKey(
        CryptoDevice,
        on_delete=models.CASCADE,
        related_name="signed_prekeys",
    )
    key_id = models.PositiveIntegerField()
    public_key = models.JSONField()
    signature = models.TextField()
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["device", "key_id"],
                name="unique_signed_prekey_per_device_key_id",
            ),
        ]
        indexes = [
            models.Index(fields=["device", "is_active", "-created_at"]),
        ]

class OneTimePreKey(models.Model):
    device = models.ForeignKey(
        CryptoDevice,
        on_delete=models.CASCADE,
        related_name="one_time_prekeys",
    )
    key_id = models.PositiveIntegerField()
    public_key = models.JSONField()
    consumed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["device", "key_id"],
                name="unique_otpk_per_device_key_id",
            ),
        ]
        indexes = [
            models.Index(fields=["device", "consumed_at", "key_id"]),
        ]

class UserSession(models.Model):
    """
    Durable session & device registry linked to SimpleJWT refresh token JTIs.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="active_sessions",
    )
    crypto_device = models.ForeignKey(
        CryptoDevice,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="sessions",
    )
    refresh_jti = models.CharField(max_length=128, unique=True)
    device_name = models.CharField(max_length=120, default="Web Browser")
    platform = models.CharField(max_length=64, blank=True)
    browser = models.CharField(max_length=64, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=300, blank=True)
    last_active_at = models.DateTimeField(auto_now_add=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(fields=["user", "revoked_at", "-last_active_at"]),
        ]

    @property
    def is_active(self) -> bool:
        return self.revoked_at is None

class TwoFactorConfig(models.Model):
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="two_factor",
    )
    totp_secret = models.CharField(max_length=64)
    is_enabled = models.BooleanField(default=False)
    # Prevents replay of the same 30-second TOTP time-step
    last_used_timestep = models.BigIntegerField(null=True, blank=True)
    enabled_at = models.DateTimeField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

class TwoFactorRecoveryCode(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="two_factor_recovery_codes",
    )
    code_hash = models.CharField(max_length=128)
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(fields=["user", "used_at"]),
        ]

class SecurityEvent(models.Model):
    class EventType(models.TextChoices):
        NEW_LOGIN = "new_login", "New device login"
        DEVICE_REGISTERED = "device_registered", "Cryptographic device registered"
        DEVICE_REVOKED = "device_revoked", "Device revoked"
        SESSIONS_REVOKED = "sessions_revoked", "Other sessions signed out"
        PASSWORD_CHANGED = "password_changed", "Password changed"
        PASSWORD_RESET = "password_reset", "Password reset"
        EMAIL_CHANGED = "email_changed", "Email address changed"
        PHONE_CHANGED = "phone_changed", "Phone number changed"
        TWO_FA_ENABLED = "two_fa_enabled", "Two-step verification enabled"
        TWO_FA_DISABLED = "two_fa_disabled", "Two-step verification disabled"
        SUSPICIOUS_LOGIN = "suspicious_login", "Failed or suspicious login attempt"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="security_events",
    )
    event_type = models.CharField(max_length=32, choices=EventType.choices)
    device_name = models.CharField(max_length=120, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(fields=["user", "-created_at"]),
        ]

class AbuseReport(models.Model):
    class Category(models.TextChoices):
        SPAM = "spam", "Spam or unwanted messages"
        HARASSMENT = "harassment", "Harassment or bullying"
        IMPERSONATION = "impersonation", "Impersonation"
        INAPPROPRIATE = "inappropriate", "Inappropriate or harmful content"
        SCAM = "scam", "Fraud or scam"
        OTHER = "other", "Other"

    class Status(models.TextChoices):
        OPEN = "open", "Open"
        UNDER_REVIEW = "under_review", "Under review"
        RESOLVED = "resolved", "Resolved"
        DISMISSED = "dismissed", "Dismissed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    reporter = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="submitted_reports",
    )
    reported_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="reports_against",
    )
    reported_message = models.ForeignKey(
        "messaging.Message",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="abuse_reports",
    )
    category = models.CharField(
        max_length=24,
        choices=Category.choices,
        default=Category.OTHER,
    )
    description = models.TextField(blank=True, max_length=1000)
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.OPEN,
    )
    reviewer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="reviewed_reports",
    )
    reviewer_notes = models.TextField(blank=True)
    reviewed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(reported_user__isnull=False) | Q(reported_message__isnull=False),
                name="abuse_report_requires_target",
            ),
        ]
        indexes = [
            models.Index(fields=["status", "-created_at"]),
            models.Index(fields=["reporter", "-created_at"]),
        ]
