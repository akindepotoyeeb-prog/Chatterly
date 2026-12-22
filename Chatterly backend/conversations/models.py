import uuid
from django.conf import settings
from django.db import models
from django.db.models import Q


class Conversation(models.Model):
    class Type(models.TextChoices):
        DIRECT = "direct", "Direct"
        GROUP = "group", "Group"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    type = models.CharField(
        max_length=20,
        choices=Type.choices,
        default=Type.DIRECT,
    )
    # Canonical sorted "min_user_id:max_user_id" key for 1-to-1 conversations.
    # Guarantees at most one direct conversation between any pair of users.
    direct_key = models.CharField(
        max_length=64,
        unique=True,
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=120, blank=True)
    description = models.TextField(blank=True)
    avatar = models.ImageField(upload_to="group_avatars/", blank=True, null=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_conversations",
    )

    disappearing_seconds = models.PositiveIntegerField(null=True, blank=True)
    encryption_epoch = models.PositiveIntegerField(default=1)

    last_message_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=(
                    (Q(type="direct") & Q(direct_key__isnull=False))
                    | (Q(type="group") & Q(direct_key__isnull=True))
                ),
                name="conversation_direct_key_consistency",
            ),
        ]
        indexes = [
            models.Index(fields=["-last_message_at", "-created_at"]),
            models.Index(fields=["type", "-updated_at"]),
        ]

    @staticmethod
    def build_direct_key(user_a_id, user_b_id) -> str:
        low, high = sorted([int(user_a_id), int(user_b_id)])
        return f"{low}:{high}"

    def __str__(self):
        return f"Conversation({self.id}, {self.type})"


class ConversationParticipant(models.Model):
    class Role(models.TextChoices):
        OWNER = "owner", "Owner"
        ADMIN = "admin", "Admin"
        MEMBER = "member", "Member"

    conversation = models.ForeignKey(
        Conversation,
        on_delete=models.CASCADE,
        related_name="participants",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="conversation_memberships",
    )
    role = models.CharField(
        max_length=20,
        choices=Role.choices,
        default=Role.MEMBER,
    )
    is_active = models.BooleanField(default=True)
    joined_at = models.DateTimeField(auto_now_add=True)
    left_at = models.DateTimeField(null=True, blank=True)
    last_read_message_id = models.UUIDField(null=True, blank=True)
    last_read_at = models.DateTimeField(null=True, blank=True)
    is_muted = models.BooleanField(default=False)
    is_archived = models.BooleanField(default=False)
    archived_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["conversation", "user"],
                name="unique_conversation_participant",
            ),
        ]
        indexes = [
            models.Index(fields=["user", "is_active"]),
            models.Index(fields=["user", "is_active", "is_archived"]),
            models.Index(fields=["conversation", "is_active", "role"]),
        ]


    def __str__(self):
        return f"Participant(conv={self.conversation_id}, user={self.user_id}, role={self.role})"
