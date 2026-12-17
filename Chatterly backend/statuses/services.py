from datetime import timedelta
from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Count, Exists, OuterRef, Prefetch, Q
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError


from django.db import IntegrityError
from conversations.services import get_or_create_direct_conversation
from messaging.realtime import broadcast_to_conversation, broadcast_to_user
from messaging.serializers import MessageSerializer
from messaging.services import send_text_message
from notifications.models import Notification
from notifications.tasks import queue_notification

from friends.services import (
    are_friends,
    get_blocked_user_ids,
    get_friend_ids,
    is_blocked_between,
)
from .models import (
    STATUS_LIFETIME_HOURS,
    Status,
    StatusAudienceUser,
    StatusMute,
    StatusReaction,
    StatusView,
)
from .validators import (
    validate_and_prepare_image,
    validate_and_prepare_video,
    validate_text_fields,
)

User = get_user_model()

ALLOWED_STATUS_REACTION_EMOJIS = {
    "❤️",
    "😂",
    "😮",
    "😢",
    "👏",
    "🔥",
    "👍",
    "😍",
    "🎉",
    "🙏",
}
MAX_STATUS_REPLY_LENGTH = 2000

def validate_audience_selection(
    owner,
    privacy_type: str,
    excluded_user_ids: list[int] | None = None,
    included_user_ids: list[int] | None = None,
) -> tuple[list[int], list[int]]:
    clean_excluded = sorted({int(uid) for uid in (excluded_user_ids or [])})
    clean_included = sorted({int(uid) for uid in (included_user_ids or [])})

    if privacy_type == Status.PrivacyType.MY_FRIENDS:
        if clean_excluded or clean_included:
            raise ValidationError(
                {"detail": "Do not pass excluded or included users when privacy is 'my_friends'."}
            )
        return [], []

    if privacy_type == Status.PrivacyType.FRIENDS_EXCEPT:
        if clean_included:
            raise ValidationError(
                {"included_user_ids": "included_user_ids is not allowed when privacy is 'friends_except'."}
            )
        target_ids = clean_excluded
        field_name = "excluded_user_ids"
    elif privacy_type == Status.PrivacyType.ONLY_SHARE_WITH:
        if clean_excluded:
            raise ValidationError(
                {"excluded_user_ids": "excluded_user_ids is not allowed when privacy is 'only_share_with'."}
            )
        if not clean_included:
            raise ValidationError(
                {"included_user_ids": "Select at least one accepted friend for 'only_share_with'."}
            )
        target_ids = clean_included
        field_name = "included_user_ids"
    else:
        raise ValidationError({"privacy_type": "Invalid privacy type."})

    if owner.id in target_ids:
        raise ValidationError({field_name: "You cannot include yourself in the audience list."})

    if target_ids:
        valid_users = list(
            User.objects.filter(
                id__in=target_ids,
                is_active=True,
                email_verified=True,
            ).values_list("id", flat=True)
        )
        if len(valid_users) != len(target_ids):
            raise ValidationError({field_name: "One or more selected users were not found."})

        friend_set = set(get_friend_ids(owner.id))
        blocked_set = get_blocked_user_ids(owner.id)

        for uid in target_ids:
            if uid in blocked_set or uid not in friend_set:
                raise PermissionDenied(
                    "Audience selections can only include your accepted, unblocked friends."
                )

    return clean_excluded, clean_included


def _sync_audience_entries(
    status_obj: Status,
    privacy_type: str,
    excluded_ids: list[int],
    included_ids: list[int],
) -> None:
    StatusAudienceUser.objects.filter(status=status_obj).delete()

    entries = []
    if privacy_type == Status.PrivacyType.FRIENDS_EXCEPT and excluded_ids:
        entries = [
            StatusAudienceUser(
                status=status_obj,
                user_id=uid,
                relation_type=StatusAudienceUser.RelationType.EXCLUDE,
            )
            for uid in excluded_ids
        ]
    elif privacy_type == Status.PrivacyType.ONLY_SHARE_WITH and included_ids:
        entries = [
            StatusAudienceUser(
                status=status_obj,
                user_id=uid,
                relation_type=StatusAudienceUser.RelationType.INCLUDE,
            )
            for uid in included_ids
        ]

    if entries:
        StatusAudienceUser.objects.bulk_create(entries)


def create_status(
    owner,
    status_type: str,
    text_content: str = "",
    media_file=None,
    background_color: str = "#0f172a",
    font_style: str = "sans",
    privacy_type: str = Status.PrivacyType.MY_FRIENDS,
    excluded_user_ids: list[int] | None = None,
    included_user_ids: list[int] | None = None,
) -> Status:
    if not owner.is_active or not owner.email_verified:
        raise PermissionDenied("Verify your account before posting a status.")

    clean_text, clean_bg, clean_font = validate_text_fields(
        status_type=status_type,
        text_content=text_content,
        background_color=background_color,
        font_style=font_style,
    )

    media_metadata = {}
    if status_type == Status.StatusType.TEXT:
        if media_file is not None:
            raise ValidationError({"media_file": "Text statuses cannot include a media file."})
    elif status_type == Status.StatusType.IMAGE:
        media_metadata = validate_and_prepare_image(media_file)
    elif status_type == Status.StatusType.VIDEO:
        media_metadata = validate_and_prepare_video(media_file)
    else:
        raise ValidationError({"status_type": "Invalid status type."})

    excluded_ids, included_ids = validate_audience_selection(
        owner=owner,
        privacy_type=privacy_type,
        excluded_user_ids=excluded_user_ids,
        included_user_ids=included_user_ids,
    )

    now = timezone.now()
    expires_at = now + timedelta(hours=STATUS_LIFETIME_HOURS)

    with transaction.atomic():
        status_obj = Status.objects.create(
            owner=owner,
            status_type=status_type,
            text_content=clean_text,
            background_color=clean_bg,
            font_style=clean_font,
            media_file=media_file if status_type != Status.StatusType.TEXT else None,
            media_metadata=media_metadata,
            privacy_type=privacy_type,
            expires_at=expires_at,
        )
        _sync_audience_entries(
            status_obj=status_obj,
            privacy_type=privacy_type,
            excluded_ids=excluded_ids,
            included_ids=included_ids,
        )
        
    created_status = get_status_by_id_for_user(owner, status_obj.id)
    broadcast_new_status_to_eligible_friends(created_status)
    return created_status



def update_status_audience(
    owner,
    status_id,
    privacy_type: str,
    excluded_user_ids: list[int] | None = None,
    included_user_ids: list[int] | None = None,
) -> Status:
    now = timezone.now()
    status_obj = Status.objects.active(now).filter(id=status_id).first()
    if not status_obj:
        raise NotFound("Status not found or has expired.")

    if status_obj.owner_id != owner.id:
        raise PermissionDenied("You can only modify the audience of your own status.")

    excluded_ids, included_ids = validate_audience_selection(
        owner=owner,
        privacy_type=privacy_type,
        excluded_user_ids=excluded_user_ids,
        included_user_ids=included_user_ids,
    )

    with transaction.atomic():
        status_obj.privacy_type = privacy_type
        status_obj.save(update_fields=["privacy_type"])
        _sync_audience_entries(
            status_obj=status_obj,
            privacy_type=privacy_type,
            excluded_ids=excluded_ids,
            included_ids=included_ids,
        )

    return get_status_by_id_for_user(owner, status_obj.id)


def can_viewer_access_status(viewer, status_obj: Status) -> bool:
    if not status_obj or not status_obj.is_active:
        return False

    if status_obj.owner_id == viewer.id:
        return True

    if is_blocked_between(viewer.id, status_obj.owner_id):
        return False

    if not are_friends(viewer.id, status_obj.owner_id):
        return False

    if status_obj.privacy_type == Status.PrivacyType.MY_FRIENDS:
        return True

    if status_obj.privacy_type == Status.PrivacyType.FRIENDS_EXCEPT:
        return not StatusAudienceUser.objects.filter(
            status=status_obj,
            user_id=viewer.id,
            relation_type=StatusAudienceUser.RelationType.EXCLUDE,
        ).exists()

    if status_obj.privacy_type == Status.PrivacyType.ONLY_SHARE_WITH:
        return StatusAudienceUser.objects.filter(
            status=status_obj,
            user_id=viewer.id,
            relation_type=StatusAudienceUser.RelationType.INCLUDE,
        ).exists()

    return False


def _annotate_and_prefetch_statuses(queryset, viewer):
    viewer_viewed_subquery = StatusView.objects.filter(
        status_id=OuterRef("pk"),
        viewer_id=viewer.id,
    )
    return (
        queryset.select_related("owner", "owner__privacy_settings")
        .prefetch_related(
            Prefetch(
                "reactions",
                queryset=StatusReaction.objects.select_related("user").order_by("-updated_at"),
            ),
            Prefetch(
                "audience_entries",
                queryset=StatusAudienceUser.objects.select_related("user").order_by("user__username"),
            ),
        )
        .annotate(
            views_count=Count("views", distinct=True),
            viewer_has_viewed=Exists(viewer_viewed_subquery),
        )
    )


def get_visible_friend_statuses(viewer, include_muted: bool = False, target_owner_id: int | None = None):
    now = timezone.now()
    friend_ids = set(get_friend_ids(viewer.id))
    blocked_ids = get_blocked_user_ids(viewer.id)
    eligible_owner_ids = friend_ids - blocked_ids

    if not include_muted:
        muted_ids = set(
            StatusMute.objects.filter(muter_id=viewer.id).values_list("muted_user_id", flat=True)
        )
        eligible_owner_ids -= muted_ids

    if target_owner_id is not None:
        if target_owner_id not in eligible_owner_ids:
            return Status.objects.none()
        eligible_owner_ids = {target_owner_id}

    if not eligible_owner_ids:
        return Status.objects.none()

    excluded_subquery = StatusAudienceUser.objects.filter(
        status_id=OuterRef("pk"),
        user_id=viewer.id,
        relation_type=StatusAudienceUser.RelationType.EXCLUDE,
    )
    included_subquery = StatusAudienceUser.objects.filter(
        status_id=OuterRef("pk"),
        user_id=viewer.id,
        relation_type=StatusAudienceUser.RelationType.INCLUDE,
    )

    qs = (
        Status.objects.active(now)
        .filter(owner_id__in=eligible_owner_ids)
        .annotate(
            is_excluded=Exists(excluded_subquery),
            is_included=Exists(included_subquery),
        )
        .filter(
            Q(privacy_type=Status.PrivacyType.MY_FRIENDS)
            | Q(privacy_type=Status.PrivacyType.FRIENDS_EXCEPT, is_excluded=False)
            | Q(privacy_type=Status.PrivacyType.ONLY_SHARE_WITH, is_included=True)
        )
        .order_by("owner_id", "created_at", "id")
    )

    return _annotate_and_prefetch_statuses(qs, viewer)


def get_own_active_statuses(owner):
    now = timezone.now()
    qs = Status.objects.active(now).filter(owner=owner).order_by("created_at", "id")
    return _annotate_and_prefetch_statuses(qs, owner)


def get_status_by_id_for_user(viewer, status_id) -> Status:
    now = timezone.now()
    qs = _annotate_and_prefetch_statuses(
        Status.objects.active(now).filter(id=status_id),
        viewer,
    )
    status_obj = qs.first()
    if not status_obj or not can_viewer_access_status(viewer, status_obj):
        raise NotFound("Status not found.")
    return status_obj


def broadcast_new_status_to_eligible_friends(status_obj: Status) -> int:
    """
    Notify only eligible, unblocked friends who have not muted the owner
    via their user-scoped WebSocket channel (/ws/presence/).
    """
    owner = status_obj.owner
    friend_ids = set(get_friend_ids(owner.id))
    blocked_ids = get_blocked_user_ids(owner.id)
    candidate_ids = friend_ids - blocked_ids

    if not candidate_ids:
        return 0

    if status_obj.privacy_type == Status.PrivacyType.FRIENDS_EXCEPT:
        excluded_ids = set(
            StatusAudienceUser.objects.filter(
                status=status_obj,
                relation_type=StatusAudienceUser.RelationType.EXCLUDE,
            ).values_list("user_id", flat=True)
        )
        candidate_ids -= excluded_ids
    elif status_obj.privacy_type == Status.PrivacyType.ONLY_SHARE_WITH:
        included_ids = set(
            StatusAudienceUser.objects.filter(
                status=status_obj,
                relation_type=StatusAudienceUser.RelationType.INCLUDE,
            ).values_list("user_id", flat=True)
        )
        candidate_ids &= included_ids

    if not candidate_ids:
        return 0

    muted_by_ids = set(
        StatusMute.objects.filter(
            muted_user_id=owner.id,
            muter_id__in=candidate_ids,
        ).values_list("muter_id", flat=True)
    )
    recipient_ids = candidate_ids - muted_by_ids

    payload = {
        "status_id": str(status_obj.id),
        "owner_id": owner.id,
        "owner_username": owner.username,
        "status_type": status_obj.status_type,
        "created_at": status_obj.created_at.isoformat(),
        "expires_at": status_obj.expires_at.isoformat(),
    }
    for uid in recipient_ids:
        broadcast_to_user(uid, "status.new", payload)

    return len(recipient_ids)


def record_status_view(viewer, status_id) -> tuple[Status, bool]:
    """
    Record an idempotent view for an authorized viewer.
    Owner viewing their own status never creates a view record.
    Returns (status_obj, newly_recorded).
    """
    status_obj = get_status_by_id_for_user(viewer, status_id)
    if status_obj.owner_id == viewer.id:
        return status_obj, False

    newly_recorded = False
    try:
        with transaction.atomic():
            _, newly_recorded = StatusView.objects.get_or_create(
                status=status_obj,
                viewer=viewer,
            )
    except IntegrityError:
        newly_recorded = False

    refreshed = get_status_by_id_for_user(viewer, status_obj.id)
    return refreshed, newly_recorded


def get_status_viewers(owner, status_id):
    """
    Return ordered StatusView records for the status owner only.
    """
    now = timezone.now()
    status_obj = Status.objects.active(now).filter(id=status_id).first()
    if not status_obj:
        raise NotFound("Status not found.")

    if status_obj.owner_id != owner.id:
        raise PermissionDenied("Only the status owner can view the viewer list.")

    return (
        StatusView.objects.filter(status=status_obj)
        .select_related("viewer", "viewer__privacy_settings")
        .order_by("-viewed_at", "-id")
    )


def react_to_status(viewer, status_id, emoji: str) -> Status:
    clean_emoji = (emoji or "").strip()
    if clean_emoji not in ALLOWED_STATUS_REACTION_EMOJIS:
        raise ValidationError(
            {
                "emoji": f"Unsupported reaction emoji. Allowed: {' '.join(sorted(ALLOWED_STATUS_REACTION_EMOJIS))}"
            }
        )

    status_obj = get_status_by_id_for_user(viewer, status_id)
    if status_obj.owner_id == viewer.id:
        raise ValidationError({"detail": "You cannot react to your own status."})

    with transaction.atomic():
        reaction, created = StatusReaction.objects.update_or_create(
            status=status_obj,
            user=viewer,
            defaults={"emoji": clean_emoji},
        )

    # Notify owner unless owner has muted or blocked viewer
    owner_muted_viewer = StatusMute.objects.filter(
        muter_id=status_obj.owner_id,
        muted_user_id=viewer.id,
    ).exists()
    if not owner_muted_viewer and not is_blocked_between(viewer.id, status_obj.owner_id):
        queue_notification(
            recipient_id=status_obj.owner_id,
            actor_id=viewer.id,
            notification_type=Notification.Type.STATUS_REACTION,
            title=f"{viewer.username} reacted {clean_emoji} to your status",
            body=status_obj.text_content[:100] if status_obj.text_content else f"{status_obj.status_type.capitalize()} status",
            data={
                "status_id": str(status_obj.id),
                "emoji": clean_emoji,
                "user_id": viewer.id,
            },
            dedupe_key=f"status_react:{status_obj.id}:{viewer.id}:{clean_emoji}",
        )

    return get_status_by_id_for_user(viewer, status_obj.id)


def remove_status_reaction(viewer, status_id) -> Status:
    status_obj = get_status_by_id_for_user(viewer, status_id)
    StatusReaction.objects.filter(status=status_obj, user=viewer).delete()
    return get_status_by_id_for_user(viewer, status_obj.id)


def reply_to_status(viewer, status_id, content: str, client_msg_id=None) -> dict:
    """
    Send a private reply to an active, authorized status using the existing
    direct conversation and messaging pipeline.
    """
    status_obj = get_status_by_id_for_user(viewer, status_id)
    if status_obj.owner_id == viewer.id:
        raise ValidationError({"detail": "You cannot reply to your own status."})

    clean_content = (content or "").strip()
    if not clean_content:
        raise ValidationError({"content": "Reply message cannot be empty."})
    if len(clean_content) > MAX_STATUS_REPLY_LENGTH:
        raise ValidationError(
            {"content": f"Reply cannot exceed {MAX_STATUS_REPLY_LENGTH} characters."}
        )

    conversation, _ = get_or_create_direct_conversation(viewer, status_obj.owner_id)

    status_reference = {
        "status_reply": {
            "status_id": str(status_obj.id),
            "owner_id": status_obj.owner_id,
            "owner_username": status_obj.owner.username,
            "status_type": status_obj.status_type,
            "text_preview": status_obj.text_content[:140] if status_obj.text_content else "",
            "expires_at": status_obj.expires_at.isoformat(),
        }
    }

    message, created = send_text_message(
        sender=viewer,
        conversation_id=conversation.id,
        content=clean_content,
        client_msg_id=client_msg_id,
        metadata=status_reference,
    )

    serialized_msg = MessageSerializer(message).data
    broadcast_to_conversation(
        conversation.id,
        "message.new",
        {"message": serialized_msg},
    )

    queue_notification(
        recipient_id=status_obj.owner_id,
        actor_id=viewer.id,
        notification_type=Notification.Type.STATUS_REPLY,
        title=f"{viewer.username} replied to your status",
        body=clean_content[:120],
        data={
            "status_id": str(status_obj.id),
            "conversation_id": str(conversation.id),
            "message_id": str(message.id),
        },
        dedupe_key=f"status_reply:{message.id}",
    )

    return {
        "conversation_id": str(conversation.id),
        "message": serialized_msg,
        "created": created,
    }


def delete_status_media_safely(status_obj: Status) -> bool:
    """
    Safely deletes the storage file for a Status if no other Status row
    references the same storage path. Idempotent and retry-safe.
    """
    if status_obj.media_cleaned_at is not None:
        return False

    file_name = status_obj.media_file.name if status_obj.media_file else ""
    if file_name:
        still_referenced = (
            Status.objects.filter(media_file=file_name)
            .exclude(id=status_obj.id)
            .exists()
        )
        if not still_referenced:
            storage = status_obj.media_file.storage
            if storage.exists(file_name):
                storage.delete(file_name)

    status_obj.media_file = None
    status_obj.media_cleaned_at = timezone.now()
    status_obj.save(update_fields=["media_file", "media_cleaned_at"])
    return True


def delete_own_status(owner, status_id) -> None:
    """
    Soft-delete an active status owned by `owner` and immediately remove its media file.
    """
    now = timezone.now()
    status_obj = Status.objects.active(now).filter(id=status_id).first()
    if not status_obj:
        raise NotFound("Status not found.")

    if status_obj.owner_id != owner.id:
        raise PermissionDenied("You can only delete your own status.")

    with transaction.atomic():
        status_obj.deleted_at = now
        status_obj.save(update_fields=["deleted_at"])
        delete_status_media_safely(status_obj)


def mute_user_statuses(muter, target_user_id: int) -> StatusMute:
    if muter.id == target_user_id:
        raise ValidationError({"user_id": "You cannot mute your own statuses."})

    target = User.objects.filter(
        id=target_user_id,
        is_active=True,
        email_verified=True,
    ).first()
    if not target:
        raise NotFound("User not found.")

    if is_blocked_between(muter.id, target.id) or not are_friends(muter.id, target.id):
        raise PermissionDenied("You can only mute statuses from your accepted friends.")

    mute_obj, _ = StatusMute.objects.get_or_create(
        muter=muter,
        muted_user=target,
    )
    return mute_obj


def unmute_user_statuses(muter, target_user_id: int) -> None:
    deleted, _ = StatusMute.objects.filter(
        muter=muter,
        muted_user_id=target_user_id,
    ).delete()
    if not deleted:
        raise ValidationError({"detail": "This user's statuses are not muted."})
