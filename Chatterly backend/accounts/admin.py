from django.contrib import admin
from django.contrib.auth.admin import UserAdmin
from .models import User, UserPrivacySettings, VerificationCode


@admin.register(User)
class CustomUserAdmin(UserAdmin):
    list_display = ("id", "username", "email", "email_verified", "phone_verified", "is_active")


@admin.register(UserPrivacySettings)
class UserPrivacySettingsAdmin(admin.ModelAdmin):
    list_display = (
        "user",
        "email_visibility",
        "phone_visibility",
        "online_status_visibility",
        "last_seen_visibility",
        "allow_email_discovery",
        "allow_phone_discovery",
    )


@admin.register(VerificationCode)
class VerificationCodeAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "purpose", "channel", "expires_at", "consumed_at")
