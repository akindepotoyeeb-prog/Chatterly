from django.contrib import admin
from .models import Message, MessageAttachment, MessageHiddenForUser, MessageReaction, MessageReceipt, PinnedMessage


@admin.register(Message)
class MessageAdmin(admin.ModelAdmin):
    list_display = ("id", "conversation", "sender", "message_type", "created_at", "deleted_for_everyone_at")
    list_filter = ("message_type",)


@admin.register(MessageReceipt)
class MessageReceiptAdmin(admin.ModelAdmin):
    list_display = ("id", "message", "user", "delivered_at", "read_at")


admin.site.register(MessageAttachment)
admin.site.register(MessageReaction)
admin.site.register(MessageHiddenForUser)
admin.site.register(PinnedMessage)
