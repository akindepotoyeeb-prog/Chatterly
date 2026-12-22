from django.contrib import admin
from .models import CallParticipant, CallSession


@admin.register(CallSession)
class CallSessionAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "conversation",
        "initiator",
        "call_type",
        "call_scope",
        "status",
        "started_at",
        "ended_at",
    )
    list_filter = ("call_type", "call_scope", "status")


@admin.register(CallParticipant)
class CallParticipantAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "call_session",
        "user",
        "role",
        "status",
        "joined_at",
        "left_at",
    )
    list_filter = ("role", "status")
