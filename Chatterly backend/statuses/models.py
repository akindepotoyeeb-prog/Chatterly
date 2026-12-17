import uuid
from datetime import timedelta

from django.conf import settings
from django.db import models
from django.db.models import F, Q
from django.utils import timezone

STATUS_LIFETIME_HOURS = 24


def default_status_expiry():
    return timezone.now() + timedelta(hours=STATUS_LIFETIME_HOURS)


class StatusQuerySet(models.QuerySet):
    def active(self, now=None):
        current = now or timezone.now()
        return self.filter(
            deleted_at__isnull=True,
            expires_at__gt=current,
        )

    def expired_or_deleted(self, now=None):
        current = now or timezone.now()
        return self.filter(
            Q(deleted_at__isnull=False) | Q(expires_at__lte=current)
        )


class Status(models.Model):
    class StatusType(models.TextChoices):
        TEXT = "text", "Text"
        IMAGE = "image", "Image"
        VIDEO = "video", "Video"

    class PrivacyType(models.TextChoices):
        MY_FRIENDS = "my_friends", "My friends"
        FRIENDS_EXCEPT = "friends_except", "Friends except"
        ONLY_SHARE_WITH = "only_share_with", "Only share with"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="statuses",
    )
    status_type = models.CharField(
        max_length=16,
        choices=StatusType.choices,
        default=StatusType.TEXT,
    )
    text_content = models.TextField(blank=True)
    background_color = models.CharField(max_length=20, blank=True, default="#0f172a")
    font_style = models.CharField(max_length=32, blank=True, default="sans")

    media_file = models.FileField(
        upload_to="statuses/%Y/%m/%d/",
        null=True,
        blank=True,
    )
    media_metadata = models.JSONField(default=dict, blank=True)

    privacy_type = models.CharField(
        max_length=24,
        choices=PrivacyType.choices,
        default=PrivacyType.MY_FRIENDS,
    )

    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField(default=default_status_expiry, db_index=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    media_cleaned_at = models.DateTimeField(null=True, blank=True)

    objects = StatusQuerySet.as_manager()

    class Meta:
        ordering = ["created_at", "id"]
        indexes = [
            models.Index(fields=["owner", "deleted_at", "expires_at", "created_at"]),
            models.Index(fields=["deleted_at", "expires_at", "-created_at"]),
            models.Index(fields=["media_cleaned_at", "expires_at"]),
        ]

    @property
    def is_expired(self) -> bool:
        return timezone.now() >= self.expires_at

    @property
    def is_active(self) -> bool:
        return self.deleted_at is None and not self.is_expired

    def save(self, *args, **kwargs):
        if self.created_at and not self.expires_at:
            self.expires_at = self.created_at + timedelta(hours=STATUS_LIFETIME_HOURS)
        elif not self.expires_at:
            self.expires_at = default_status_expiry()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"Status({self.id}, owner={self.owner_id}, type={self.status_type})"


class StatusAudienceUser(models.Model):
    class RelationType(models.TextChoices):
        EXCLUDE = "exclude", "Exclude"
        INCLUDE = "include", "Include"

    status = models.ForeignKey(
        Status,
        on_delete=models.CASCADE,
        related_name="audience_entries",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="status_audience_entries",
    )
    relation_type = models.CharField(
        max_length=16,
        choices=RelationType.choices,
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["status", "user"],
                name="unique_status_audience_user",
            ),
        ]
        indexes = [
            models.Index(fields=["status", "relation_type", "user"]),
            models.Index(fields=["user", "relation_type"]),
        ]

    def __str__(self):
        return f"StatusAudienceUser(status={self.status_id}, user={self.user_id}, {self.relation_type})"


class StatusView(models.Model):
    status = models.ForeignKey(
        Status,
        on_delete=models.CASCADE,
        related_name="views",
    )
    viewer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="viewed_statuses",
    )
    viewed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["status", "viewer"],
                name="unique_status_viewer",
            ),
        ]
        indexes = [
            models.Index(fields=["status", "-viewed_at"]),
            models.Index(fields=["viewer", "status"]),
        ]

    def __str__(self):
        return f"StatusView(status={self.status_id}, viewer={self.viewer_id})"


class StatusReaction(models.Model):
    status = models.ForeignKey(
        Status,
        on_delete=models.CASCADE,
        related_name="reactions",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="status_reactions",
    )
    emoji = models.CharField(max_length=32)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["status", "user"],
                name="unique_status_reaction_per_user",
            ),
        ]
        indexes = [
            models.Index(fields=["status", "-updated_at"]),
            models.Index(fields=["status", "emoji"]),
        ]

    def __str__(self):
        return f"StatusReaction(status={self.status_id}, user={self.user_id}, emoji={self.emoji})"


class StatusMute(models.Model):
    muter = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="muted_status_users",
    )
    muted_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="status_muted_by",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=~Q(muter=F("muted_user")),
                name="status_mute_no_self",
            ),
            models.UniqueConstraint(
                fields=["muter", "muted_user"],
                name="unique_status_mute_pair",
            ),
        ]
        indexes = [
            models.Index(fields=["muter", "-created_at"]),
            models.Index(fields=["muter", "muted_user"]),
        ]

    def __str__(self):
        return f"StatusMute({self.muter_id} muted {self.muted_user_id})"
