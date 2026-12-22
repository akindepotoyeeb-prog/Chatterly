from django.conf import settings
from django.contrib.auth.models import AbstractUser
from django.db import models
from django.db.models.signals import post_save
from django.dispatch import receiver


class User(AbstractUser):
    email = models.EmailField(unique=True)
    # Phone number is optional. NULL allows multiple accounts
    # to exist without a phone number while preserving uniqueness
    # for phone numbers that users actually provide.
    phone_number = models.CharField(max_length=20, unique=True, blank=True, null=True)
    email_verified = models.BooleanField(default=False)
    phone_verified = models.BooleanField(default=False)
    about = models.CharField(max_length=160, blank=True)
    bio = models.TextField(blank=True)
    profile_picture = models.ImageField(upload_to="profile_pictures/", blank=True, null=True)
    last_seen_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    
    def __str__(self):
        return self.username


class UserPrivacySettings(models.Model):
    class Visibility(models.TextChoices):
        EVERYONE = "everyone", "Everyone"
        FRIENDS = "friends", "Friends only"
        NOBODY = "nobody", "Nobody"

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="privacy_settings",
    )
    email_visibility = models.CharField(
        max_length=20,
        choices=Visibility.choices,
        default=Visibility.NOBODY,
    )
    phone_visibility = models.CharField(
        max_length=20,
        choices=Visibility.choices,
        default=Visibility.FRIENDS,
    )
    profile_photo_visibility = models.CharField(
        max_length=20,
        choices=Visibility.choices,
        default=Visibility.EVERYONE,
    )
    about_visibility = models.CharField(
        max_length=20,
        choices=Visibility.choices,
        default=Visibility.EVERYONE,
    )
    online_status_visibility = models.CharField(
        max_length=20,
        choices=Visibility.choices,
        default=Visibility.FRIENDS,
    )
    last_seen_visibility = models.CharField(
        max_length=20,
        choices=Visibility.choices,
        default=Visibility.FRIENDS,
    )
    allow_email_discovery = models.BooleanField(default=True)
    allow_phone_discovery = models.BooleanField(default=True)
    allow_friend_requests = models.BooleanField(default=True)

    who_can_message = models.CharField(
        max_length=20,
        choices=Visibility.choices,
        default=Visibility.FRIENDS,
    )
    who_can_call = models.CharField(
        max_length=20,
        choices=Visibility.choices,
        default=Visibility.FRIENDS,
    )
    who_can_add_to_groups = models.CharField(
        max_length=20,
        choices=Visibility.choices,
        default=Visibility.FRIENDS,
    )
    read_receipts_enabled = models.BooleanField(default=True)
    typing_indicators_enabled = models.BooleanField(default=True)


    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "User privacy settings"
        verbose_name_plural = "User privacy settings"

    def __str__(self):
        return f"Privacy settings for {self.user_id}"


@receiver(post_save, sender=User)
def ensure_user_privacy_settings(sender, instance, created, **kwargs):
    if created:
        UserPrivacySettings.objects.get_or_create(user=instance)


class VerificationCode(models.Model):
    class Purpose(models.TextChoices):
        VERIFY_EMAIL = "verify_email", "Verify email"
        VERIFY_PHONE = "verify_phone", "Verify phone"
        PASSWORD_RESET = "password_reset", "Password reset"
        CHANGE_EMAIL = "change_email", "Change email"
        CHANGE_PHONE = "change_phone", "Change phone"

    class Channel(models.TextChoices):
        EMAIL = "email", "Email"
        SMS = "sms", "SMS"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="verification_codes",
    )
    purpose = models.CharField(
        max_length=30,
        choices=Purpose.choices,
    )
    channel = models.CharField(
        max_length=10,
        choices=Channel.choices,
        default="email",
    )
    destination = models.CharField(max_length=254)

    # Store a password-style hash, never the raw code.
    code_hash = models.CharField(max_length=128)

    # Used when verifying a proposed new email or phone
    target_value = models.CharField(
        max_length=254,
        blank=True,
    )
    expires_at = models.DateTimeField()
    attempts = models.PositiveSmallIntegerField(default=0)
    consumed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(fields=["purpose", "created_at"]),
        ]

    def __str__(self):
        return f"{self.purpose} for user {self.user_id}"
