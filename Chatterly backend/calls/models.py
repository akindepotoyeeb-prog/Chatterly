import uuid
from django.conf import settings
from django.db import models
from django.db.models import Q

ACTIVE_CALL_STATUSES = (
    "initiating",
    "ringing",
    "accepted",
    "connecting",
    "active",
)

TERMINAL_CALL_STATUSES = (
    "rejected",
    "cancelled",
    "missed",
    "ended",
    "failed",
)


class CallSession(models.Model):
    class CallType(models.TextChoices):
        VOICE = "voice", "Voice"
        VIDEO = "video", "Video"

    class CallScope(models.TextChoices):
        DIRECT = "direct", "Direct"
        GROUP = "group", "Group"

    class Status(models.TextChoices):
        INITIATING = "initiating", "Initiating"
        RINGING = "ringing", "Ringing"
        ACCEPTED = "accepted", "Accepted"
        CONNECTING = "connecting", "Connecting"
        ACTIVE = "active", "Active"
        REJECTED = "rejected", "Rejected"
        CANCELLED = "cancelled", "Cancelled"
        MISSED = "missed", "Missed"
        ENDED = "ended", "Ended"
        FAILED = "failed", "Failed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    conversation = models.ForeignKey(
        "conversations.Conversation",
        on_delete=models.CASCADE,
        related_name="call_sessions",
    )
    initiator = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="initiated_calls",
    )
    call_type = models.CharField(
        max_length=12,
        choices=CallType.choices,
        default=CallType.VOICE,
    )
    call_scope = models.CharField(
        max_length=12,
        choices=CallScope.choices,
        default=CallScope.DIRECT,
    )
    status = models.CharField(
        max_length=16,
        choices=Status.choices,
        default=Status.INITIATING,
    )
    sfu_room_name = models.CharField(max_length=120, blank=True)
    started_at = models.DateTimeField(auto_now_add=True)
    answered_at = models.DateTimeField(null=True, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    end_reason = models.CharField(max_length=64, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["conversation"],
                condition=Q(status__in=ACTIVE_CALL_STATUSES),
                name="unique_active_call_per_conversation",
            ),
        ]
        indexes = [
            models.Index(fields=["conversation", "-created_at"]),
            models.Index(fields=["status", "created_at"]),
            models.Index(fields=["initiator", "-created_at"]),
        ]

    @property
    def is_live(self) -> bool:
        return self.status in ACTIVE_CALL_STATUSES

    @property
    def duration_seconds(self) -> int:
        if not self.answered_at:
            return 0
        end_ref = self.ended_at
        if not end_ref:
            from django.utils import timezone
            end_ref = timezone.now()
        delta = (end_ref - self.answered_at).total_seconds()
        return max(0, int(round(delta)))

    def __str__(self):
        return f"CallSession({self.id}, {self.call_type}, {self.status})"


class CallParticipant(models.Model):
    class Role(models.TextChoices):
        HOST = "host", "Host"
        PARTICIPANT = "participant", "Participant"

    class Status(models.TextChoices):
        INVITED = "invited", "Invited"
        RINGING = "ringing", "Ringing"
        JOINED = "joined", "Joined"
        LEFT = "left", "Left"
        REJECTED = "rejected", "Rejected"
        MISSED = "missed", "Missed"
        BUSY = "busy", "Busy"

    call_session = models.ForeignKey(
        CallSession,
        on_delete=models.CASCADE,
        related_name="participants",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="call_participations",
    )
    role = models.CharField(
        max_length=16,
        choices=Role.choices,
        default=Role.PARTICIPANT,
    )
    status = models.CharField(
        max_length=16,
        choices=Status.choices,
        default=Status.INVITED,
    )
    joined_at = models.DateTimeField(null=True, blank=True)
    left_at = models.DateTimeField(null=True, blank=True)
    is_muted = models.BooleanField(default=False)
    is_camera_on = models.BooleanField(default=False)
    is_screen_sharing = models.BooleanField(default=False)
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["call_session", "user"],
                name="unique_call_participant_per_session",
            ),
        ]
        indexes = [
            models.Index(fields=["user", "-created_at"]),
            models.Index(fields=["user", "status"]),
            models.Index(fields=["call_session", "status"]),
        ]

    def __str__(self):
        return f"CallParticipant(call={self.call_session_id}, user={self.user_id}, status={self.status})"
