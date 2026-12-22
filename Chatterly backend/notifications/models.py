import uuid
from django.conf import settings
from django.db import models
from django.db.models import Q


class Notification(models.Model):
    class Type(models.TextChoices):
        FRIEND_REQUEST_RECEIVED = "friend_request_received", "Friend request received"

        FRIEND_REQUEST_ACCEPTED = "friend_request_accepted", "Friend request accepted"
        NEW_MESSAGE = "new_message", "New message"
        MESSAGE_REACTION = "message_reaction", "Message reaction"
        GROUP_MEMBER_ADDED = "group_member_added", "Group member added"
        GROUP_ROLE_CHANGED = "group_role_changed", "Group role changed"
        STATUS_REPLY = "status_reply", "Status reply"
        STATUS_REACTION = "status_reaction", "Status reaction"
        NEW_FRIEND_STATUS = "new_friend_status", "New friend status"
        INCOMING_CALL = "incoming_call", "Incoming call"
        MISSED_CALL = "missed_call", "Missed call"
        SECURITY_ALERT = "security_alert", "Security alert"



    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    recipient = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="notifications",
    )
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="triggered_notifications",
    )
    type = models.CharField(max_length=40, choices=Type.choices)
    title = models.CharField(max_length=160)
    body = models.TextField(blank=True)
    data = models.JSONField(default=dict, blank=True)
    dedupe_key = models.CharField(max_length=120, null=True, blank=True)
    is_read = models.BooleanField(default=False)
    read_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["recipient", "dedupe_key"],
                condition=Q(dedupe_key__isnull=False),
                name="unique_notification_dedupe_key_per_recipient",
            ),
        ]
        indexes = [
            models.Index(fields=["recipient", "is_read", "-created_at"]),
            models.Index(fields=["recipient", "-created_at"]),
        ]

    def __str__(self):
        return f"Notification({self.type} -> {self.recipient_id})"
