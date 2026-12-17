from django.contrib import admin
from .models import Status, StatusAudienceUser, StatusMute, StatusReaction, StatusView


@admin.register(Status)
class StatusAdmin(admin.ModelAdmin):
    list_display = ("id", "owner", "status_type", "privacy_type", "created_at", "expires_at", "deleted_at")
    list_filter = ("status_type", "privacy_type")


@admin.register(StatusAudienceUser)
class StatusAudienceUserAdmin(admin.ModelAdmin):
    list_display = ("id", "status", "user", "relation_type", "created_at")
    list_filter = ("relation_type",)


@admin.register(StatusView)
class StatusViewAdmin(admin.ModelAdmin):
    list_display = ("id", "status", "viewer", "viewed_at")


@admin.register(StatusReaction)
class StatusReactionAdmin(admin.ModelAdmin):
    list_display = ("id", "status", "user", "emoji", "updated_at")


@admin.register(StatusMute)
class StatusMuteAdmin(admin.ModelAdmin):
    list_display = ("id", "muter", "muted_user", "created_at")
