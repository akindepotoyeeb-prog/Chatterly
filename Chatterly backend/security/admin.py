from django.contrib import admin
from .models import (
    AbuseReport,
    CryptoDevice,
    OneTimePreKey,
    SecurityEvent,
    SignedPreKey,
    TwoFactorConfig,
    UserSession,
)

admin.site.register(CryptoDevice)
admin.site.register(SignedPreKey)
admin.site.register(OneTimePreKey)
admin.site.register(UserSession)
admin.site.register(TwoFactorConfig)
admin.site.register(SecurityEvent)

@admin.register(AbuseReport)
class AbuseReportAdmin(admin.ModelAdmin):
    list_display = ("id", "reporter", "reported_user", "category", "status", "created_at")
    list_filter = ("status", "category")
