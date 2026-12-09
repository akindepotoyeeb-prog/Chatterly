from django.contrib import admin
from .models import Conversation, ConversationParticipant


@admin.register(Conversation)
class ConversationAdmin(admin.ModelAdmin):
    list_display = ("id", "type", "title", "direct_key", "created_by", "last_message_at")
    list_filter = ("type",)


@admin.register(ConversationParticipant)
class ConversationParticipantAdmin(admin.ModelAdmin):
    list_display = ("id", "conversation", "user", "role", "is_active", "joined_at")
    list_filter = ("role", "is_active")
