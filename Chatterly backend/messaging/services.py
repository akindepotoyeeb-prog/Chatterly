from datetime import timedelta
from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError

from conversations.models import Conversation, ConversationParticipant
from conversations.services import get_active_membership
from friends.services import is_blocked_between
from .models import Message, MessageHiddenForUser, MessageReceipt, MessageAttachment, PinnedMessage, MessageReaction

from notifications.models import Notification
from notifications.tasks import queue_notification

from .validators import MAX_ATTACHMENTS_PER_MESSAGE, validate_and_prepare_attachment

from collections import Counter
from django.db.models import Q
from django.utils.dateparse import parse_date, parse_datetime


ALLOWED_MESSAGE_REACTION_EMOJIS = {
    "❤️",
    "😂",
    "😮",
    "😢",
    "👏",
    "🔥",
    "👍",
    "👎",
    "😍",
    "🎉",
    "🙏",
}
MAX_FORWARD_TARGETS = 10

EDIT_WINDOW_MINUTES = 15
DELETE_FOR_EVERYONE_WINDOW_HOURS = 48
MAX_TEXT_MESSAGE_LENGTH = 5000


def _ensure_direct_chat_unblocked(conversation: Conversation, sender_id: int) -> None:
    if conversation.type != Conversation.Type.DIRECT:
        return
    other_ids = list(
        ConversationParticipant.objects.filter(conversation=conversation)
        .exclude(user_id=sender_id)
        .values_list("user_id", flat=True)
    )
    for other_id in other_ids:
        if is_blocked_between(sender_id, other_id):
            raise PermissionDenied("You cannot send messages in this conversation.")


def send_text_message(
    sender,
    conversation_id,
    content: str,
    reply_to_id=None,
    client_msg_id=None,
    metadata: dict | None = None,
) -> tuple[Message, bool]:

    """
    Persist a text message safely and create recipient receipts.
    Returns (message, created).
    """
    membership = get_active_membership(conversation_id, sender.id)
    conversation = membership.conversation
    _ensure_direct_chat_unblocked(conversation, sender.id)

    clean_content = (content or "").strip()
    if not clean_content:
        raise ValidationError({"content": "Message content cannot be empty."})
    if len(clean_content) > MAX_TEXT_MESSAGE_LENGTH:
        raise ValidationError(
            {"content": f"Message cannot exceed {MAX_TEXT_MESSAGE_LENGTH} characters."}
        )

    if client_msg_id is not None:
        existing = (
            Message.objects.select_related("sender", "reply_to", "reply_to__sender")
            .prefetch_related("receipts", "attachments", "reactions")
            .filter(
                conversation_id=conversation.id,
                sender_id=sender.id,
                client_msg_id=client_msg_id,
            )
            .first()
        )
        if existing:
            return existing, False

    reply_to = None
    if reply_to_id is not None:
        reply_to = Message.objects.filter(
            id=reply_to_id,
            conversation_id=conversation.id,
        ).first()
        if not reply_to:
            raise ValidationError({"reply_to_id": "Replied message was not found in this conversation."})

    try:
        with transaction.atomic():
            message = Message.objects.create(
                conversation=conversation,
                sender=sender,
                client_msg_id=client_msg_id,
                message_type=Message.MessageType.TEXT,
                content=clean_content,
                reply_to=reply_to,
                metadata=metadata or {},
            )


            recipient_ids = list(
                ConversationParticipant.objects.filter(
                    conversation=conversation,
                    is_active=True,
                )
                .exclude(user_id=sender.id)
                .values_list("user_id", flat=True)
            )
            if recipient_ids:
                MessageReceipt.objects.bulk_create(
                    [
                        MessageReceipt(message=message, user_id=uid)
                        for uid in recipient_ids
                    ]
                )

            Conversation.objects.filter(id=conversation.id).update(
                last_message_at=message.created_at,
                updated_at=message.created_at,
            )
    except IntegrityError:
        if client_msg_id is not None:
            existing = (
                Message.objects.select_related("sender", "reply_to", "reply_to__sender")
                .prefetch_related("receipts", "attachments", "reactions")
                .get(
                    conversation_id=conversation.id,
                    sender_id=sender.id,
                    client_msg_id=client_msg_id,
                )
            )
            return existing, False
        raise

    message = (
        Message.objects.select_related("sender", "reply_to", "reply_to__sender")
        .prefetch_related("receipts", "attachments", "reactions")
        .get(id=message.id)
    )

    unmuted_recipients = list(
        ConversationParticipant.objects.filter(
            conversation_id=conversation.id,
            is_active=True,
            is_muted=False,
        )
        .exclude(user_id=sender.id)
        .values_list("user_id", flat=True)
    )
    preview = clean_content[:120]
    chat_label = conversation.title if conversation.type == Conversation.Type.GROUP else sender.username
    for uid in unmuted_recipients:
        if not is_blocked_between(sender.id, uid):
            queue_notification(
                recipient_id=uid,
                actor_id=sender.id,
                notification_type=Notification.Type.NEW_MESSAGE,
                title=f"New message from {chat_label}",
                body=preview,
                data={
                    "conversation_id": str(conversation.id),
                    "message_id": str(message.id),
                },
                dedupe_key=f"new_msg:{message.id}:{uid}",
            )


    return message, True


def get_authorized_message(user, message_id) -> tuple[Message, ConversationParticipant]:
    message = (
        Message.objects.select_related("conversation", "sender", "reply_to", "reply_to__sender")
        .prefetch_related("receipts", "attachments", "reactions")
        .filter(id=message_id)
        .first()
    )
    if not message:
        raise NotFound("Message not found.")

    membership = get_active_membership(message.conversation_id, user.id)
    if MessageHiddenForUser.objects.filter(message=message, user=user).exists():
        raise NotFound("Message not found.")

    return message, membership


def edit_message(user, message_id, new_content: str) -> Message:
    message, _ = get_authorized_message(user, message_id)

    if message.sender_id != user.id:
        raise PermissionDenied("You can only edit your own messages.")

    if message.is_deleted_for_everyone:
        raise ValidationError({"detail": "Deleted messages cannot be edited."})

    if message.message_type != Message.MessageType.TEXT:
        raise ValidationError({"detail": "Only text messages can be edited."})

    if (timezone.now() - message.created_at) > timedelta(minutes=EDIT_WINDOW_MINUTES):
        raise PermissionDenied(f"Messages can only be edited within {EDIT_WINDOW_MINUTES} minutes.")

    clean_content = (new_content or "").strip()
    if not clean_content:
        raise ValidationError({"content": "Message content cannot be empty."})
    if len(clean_content) > MAX_TEXT_MESSAGE_LENGTH:
        raise ValidationError(
            {"content": f"Message cannot exceed {MAX_TEXT_MESSAGE_LENGTH} characters."}
        )

    message.content = clean_content
    message.edited_at = timezone.now()
    message.save(update_fields=["content", "edited_at"])
    return message


def delete_message_for_me(user, message_id) -> None:
    message = Message.objects.filter(id=message_id).first()
    if not message:
        raise NotFound("Message not found.")
    get_active_membership(message.conversation_id, user.id)
    MessageHiddenForUser.objects.get_or_create(message=message, user=user)


def delete_message_for_everyone(user, message_id) -> Message:
    message, membership = get_authorized_message(user, message_id)

    if message.is_deleted_for_everyone:
        return message

    is_sender = message.sender_id == user.id
    is_group_moderator = (
        membership.conversation.type == Conversation.Type.GROUP
        and membership.role in (
            ConversationParticipant.Role.OWNER,
            ConversationParticipant.Role.ADMIN,
        )
    )

    if not is_sender and not is_group_moderator:
        raise PermissionDenied("You do not have permission to delete this message for everyone.")

    if is_sender and not is_group_moderator:
        if (timezone.now() - message.created_at) > timedelta(hours=DELETE_FOR_EVERYONE_WINDOW_HOURS):
            raise PermissionDenied(
                f"You can only delete your own messages for everyone within {DELETE_FOR_EVERYONE_WINDOW_HOURS} hours."
            )

    message.content = ""
    message.deleted_for_everyone_at = timezone.now()
    message.deleted_for_everyone_by = user
    message.save(
        update_fields=[
            "content",
            "deleted_for_everyone_at",
            "deleted_for_everyone_by",
        ]
    )

    PinnedMessage.objects.filter(message=message).delete()

    for att in list(message.attachments.all()):
        file_name = att.file.name if att.file else ""
        if file_name:
            still_referenced = (
                MessageAttachment.objects.filter(file=file_name)
                .exclude(id=att.id)
                .exists()
            )
            if not still_referenced:
                storage = att.file.storage
                if storage.exists(file_name):
                    storage.delete(file_name)
    message.attachments.all().delete()

    return message


def mark_conversation_delivered(user, conversation_id) -> list[str]:
    get_active_membership(conversation_id, user.id)
    now = timezone.now()
    pending_qs = MessageReceipt.objects.filter(
        user=user,
        delivered_at__isnull=True,
        message__conversation_id=conversation_id,
    )
    message_ids = [str(mid) for mid in pending_qs.values_list("message_id", flat=True)]
    if message_ids:
        pending_qs.update(delivered_at=now)
    return message_ids


def mark_conversation_read(user, conversation_id, up_to_message_id=None) -> list[str]:
    membership = get_active_membership(conversation_id, user.id)
    now = timezone.now()

    qs = MessageReceipt.objects.filter(
        user=user,
        read_at__isnull=True,
        message__conversation_id=conversation_id,
    )

    target_msg = None
    if up_to_message_id is not None:
        target_msg = Message.objects.filter(
            id=up_to_message_id,
            conversation_id=conversation_id,
        ).first()
        if not target_msg:
            raise ValidationError({"up_to_message_id": "Message not found in this conversation."})
        qs = qs.filter(message__created_at__lte=target_msg.created_at)

    message_ids = [str(mid) for mid in qs.values_list("message_id", flat=True)]
    if message_ids:
        qs.filter(delivered_at__isnull=True).update(delivered_at=now, read_at=now)
        qs.filter(delivered_at__isnull=False).update(read_at=now)

    latest_read = target_msg or (
        Message.objects.filter(conversation_id=conversation_id)
        .order_by("-created_at", "-id")
        .first()
    )
    if latest_read:
        membership.last_read_message_id = latest_read.id
        membership.last_read_at = now
        membership.save(update_fields=["last_read_message_id", "last_read_at"])

    return message_ids


def _auto_unarchive_recipients(conversation_id, sender_id: int) -> None:
    ConversationParticipant.objects.filter(
        conversation_id=conversation_id,
        is_active=True,
        is_muted=False,
        is_archived=True,
    ).exclude(user_id=sender_id).update(is_archived=False, archived_at=None)


def _attachment_preview_label(message_type: str, attachments_count: int) -> str:
    labels = {
        Message.MessageType.IMAGE: "Photo" if attachments_count == 1 else f"{attachments_count} photos",
        Message.MessageType.VIDEO: "Video" if attachments_count == 1 else f"{attachments_count} videos",
        Message.MessageType.DOCUMENT: "Document" if attachments_count == 1 else f"{attachments_count} documents",
        Message.MessageType.VOICE: "Voice note",
    }
    return labels.get(message_type, "Attachment")


def send_attachment_message(
    sender,
    conversation_id,
    files: list,
    content: str = "",
    explicit_type: str | None = None,
    reply_to_id=None,
    client_msg_id=None,
    duration_seconds: int | None = None,
    waveform: list | None = None,
) -> tuple[Message, bool]:
    membership = get_active_membership(conversation_id, sender.id)
    conversation = membership.conversation
    _ensure_direct_chat_unblocked(conversation, sender.id)

    if not files:
        raise ValidationError({"files": "Select at least one file to upload."})
    if len(files) > MAX_ATTACHMENTS_PER_MESSAGE:
        raise ValidationError(
            {"files": f"You can attach at most {MAX_ATTACHMENTS_PER_MESSAGE} files per message."}
        )

    clean_content = (content or "").strip()
    if len(clean_content) > MAX_TEXT_MESSAGE_LENGTH:
        raise ValidationError(
            {"content": f"Message caption cannot exceed {MAX_TEXT_MESSAGE_LENGTH} characters."}
        )

    if client_msg_id is not None:
        existing = (
            Message.objects.select_related("sender", "reply_to", "reply_to__sender")
            .prefetch_related("receipts", "attachments", "reactions__user")
            .filter(
                conversation_id=conversation.id,
                sender_id=sender.id,
                client_msg_id=client_msg_id,
            )
            .first()
        )
        if existing:
            return existing, False

    reply_to = None
    if reply_to_id is not None:
        reply_to = Message.objects.filter(
            id=reply_to_id,
            conversation_id=conversation.id,
        ).first()
        if not reply_to:
            raise ValidationError({"reply_to_id": "Replied message was not found in this conversation."})

    prepared = []
    for f in files:
        meta = validate_and_prepare_attachment(
            f,
            explicit_type=explicit_type,
            duration_seconds=duration_seconds,
            waveform=waveform,
        )
        prepared.append((f, meta))

    if any(m["attachment_type"] == "voice" for _, m in prepared) and len(prepared) > 1:
        raise ValidationError({"files": "Voice notes must be sent one at a time."})

    first_type = prepared[0][1]["attachment_type"]
    if all(m["attachment_type"] == first_type for _, m in prepared):
        msg_type = first_type
    else:
        msg_type = Message.MessageType.DOCUMENT

    with transaction.atomic():
        message = Message.objects.create(
            conversation=conversation,
            sender=sender,
            client_msg_id=client_msg_id,
            message_type=msg_type,
            content=clean_content,
            reply_to=reply_to,
        )

        MessageAttachment.objects.bulk_create(
            [
                MessageAttachment(
                    message=message,
                    attachment_type=meta["attachment_type"],
                    file=file_obj,
                    file_name=meta["file_name"],
                    file_size=meta["file_size"],
                    mime_type=meta["mime_type"],
                    width=meta["width"],
                    height=meta["height"],
                    duration_seconds=meta["duration_seconds"],
                    waveform=meta["waveform"],
                )
                for file_obj, meta in prepared
            ]
        )

        recipient_ids = list(
            ConversationParticipant.objects.filter(
                conversation=conversation,
                is_active=True,
            )
            .exclude(user_id=sender.id)
            .values_list("user_id", flat=True)
        )
        if recipient_ids:
            MessageReceipt.objects.bulk_create(
                [MessageReceipt(message=message, user_id=uid) for uid in recipient_ids]
            )

        Conversation.objects.filter(id=conversation.id).update(
            last_message_at=message.created_at,
            updated_at=message.created_at,
        )
        _auto_unarchive_recipients(conversation.id, sender.id)

    message = (
        Message.objects.select_related("sender", "reply_to", "reply_to__sender")
        .prefetch_related("receipts", "attachments", "reactions__user")
        .get(id=message.id)
    )

    unmuted_recipients = list(
        ConversationParticipant.objects.filter(
            conversation_id=conversation.id,
            is_active=True,
            is_muted=False,
        )
        .exclude(user_id=sender.id)
        .values_list("user_id", flat=True)
    )
    preview = clean_content[:120] if clean_content else _attachment_preview_label(msg_type, len(prepared))
    chat_label = conversation.title if conversation.type == Conversation.Type.GROUP else sender.username
    for uid in unmuted_recipients:
        if not is_blocked_between(sender.id, uid):
            queue_notification(
                recipient_id=uid,
                actor_id=sender.id,
                notification_type=Notification.Type.NEW_MESSAGE,
                title=f"New message from {chat_label}",
                body=preview,
                data={
                    "conversation_id": str(conversation.id),
                    "message_id": str(message.id),
                },
                dedupe_key=f"new_msg:{message.id}:{uid}",
            )

    return message, True


def get_authorized_attachment(user, attachment_id) -> MessageAttachment:
    attachment = (
        MessageAttachment.objects.select_related("message")
        .filter(id=attachment_id)
        .first()
    )
    if not attachment:
        raise NotFound("Attachment not found.")

    message = attachment.message
    if message.is_deleted_for_everyone:
        raise NotFound("Attachment not found.")

    get_active_membership(message.conversation_id, user.id)
    if MessageHiddenForUser.objects.filter(message=message, user=user).exists():
        raise NotFound("Attachment not found.")

    return attachment


def react_to_message(user, message_id, emoji: str) -> Message:
    clean_emoji = (emoji or "").strip()
    if clean_emoji not in ALLOWED_MESSAGE_REACTION_EMOJIS:
        raise ValidationError(
            {"emoji": f"Unsupported reaction emoji. Allowed: {' '.join(sorted(ALLOWED_MESSAGE_REACTION_EMOJIS))}"}
        )

    message, membership = get_authorized_message(user, message_id)
    if message.is_deleted_for_everyone:
        raise ValidationError({"detail": "Cannot react to a deleted message."})

    _ensure_direct_chat_unblocked(membership.conversation, user.id)

    with transaction.atomic():
        MessageReaction.objects.update_or_create(
            message=message,
            user=user,
            defaults={"emoji": clean_emoji},
        )

    if message.sender_id and message.sender_id != user.id:
        sender_membership = ConversationParticipant.objects.filter(
            conversation_id=message.conversation_id,
            user_id=message.sender_id,
            is_active=True,
        ).first()
        if (
            sender_membership
            and not sender_membership.is_muted
            and not is_blocked_between(user.id, message.sender_id)
        ):
            queue_notification(
                recipient_id=message.sender_id,
                actor_id=user.id,
                notification_type=Notification.Type.MESSAGE_REACTION,
                title=f"{user.username} reacted {clean_emoji} to your message",
                body=message.content[:100] if message.content else _attachment_preview_label(message.message_type, 1),
                data={
                    "conversation_id": str(message.conversation_id),
                    "message_id": str(message.id),
                    "emoji": clean_emoji,
                },
                dedupe_key=f"msg_react:{message.id}:{user.id}:{clean_emoji}",
            )

    return (
        Message.objects.select_related("sender", "reply_to", "reply_to__sender")
        .prefetch_related("receipts", "attachments", "reactions__user")
        .get(id=message.id)
    )


def remove_message_reaction(user, message_id) -> Message:
    message, _ = get_authorized_message(user, message_id)
    MessageReaction.objects.filter(message=message, user=user).delete()
    return (
        Message.objects.select_related("sender", "reply_to", "reply_to__sender")
        .prefetch_related("receipts", "attachments", "reactions__user")
        .get(id=message.id)
    )


def forward_message(user, message_id, target_conversation_ids: list) -> list[Message]:
    source_msg, _ = get_authorized_message(user, message_id)
    if source_msg.is_deleted_for_everyone:
        raise ValidationError({"detail": "Deleted messages cannot be forwarded."})

    unique_targets = list(dict.fromkeys(target_conversation_ids or []))
    if not unique_targets:
        raise ValidationError({"conversation_ids": "Select at least one destination conversation."})
    if len(unique_targets) > MAX_FORWARD_TARGETS:
        raise ValidationError(
            {"conversation_ids": f"You can forward to at most {MAX_FORWARD_TARGETS} conversations at once."}
        )

    target_convs = []
    for conv_id in unique_targets:
        membership = get_active_membership(conv_id, user.id)
        _ensure_direct_chat_unblocked(membership.conversation, user.id)
        target_convs.append(membership.conversation)

    source_attachments = list(source_msg.attachments.all())
    orig_sender = source_msg.sender
    existing_fwd = source_msg.metadata.get("forwarded") if isinstance(source_msg.metadata, dict) else None
    forwarded_meta = {
        "forwarded": {
            "is_forwarded": True,
            "original_sender_id": existing_fwd.get("original_sender_id") if existing_fwd else (orig_sender.id if orig_sender else None),
            "original_sender_username": existing_fwd.get("original_sender_username") if existing_fwd else (orig_sender.username if orig_sender else "Unknown"),
        }
    }

    created_messages = []
    with transaction.atomic():
        for conv in target_convs:
            fwd_msg = Message.objects.create(
                conversation=conv,
                sender=user,
                message_type=source_msg.message_type,
                content=source_msg.content,
                metadata=forwarded_meta,
            )
            if source_attachments:
                MessageAttachment.objects.bulk_create(
                    [
                        MessageAttachment(
                            message=fwd_msg,
                            attachment_type=att.attachment_type,
                            file=att.file.name,
                            file_name=att.file_name,
                            file_size=att.file_size,
                            mime_type=att.mime_type,
                            width=att.width,
                            height=att.height,
                            duration_seconds=att.duration_seconds,
                            waveform=att.waveform,
                        )
                        for att in source_attachments
                    ]
                )

            recipient_ids = list(
                ConversationParticipant.objects.filter(conversation=conv, is_active=True)
                .exclude(user_id=user.id)
                .values_list("user_id", flat=True)
            )
            if recipient_ids:
                MessageReceipt.objects.bulk_create(
                    [MessageReceipt(message=fwd_msg, user_id=uid) for uid in recipient_ids]
                )

            Conversation.objects.filter(id=conv.id).update(
                last_message_at=fwd_msg.created_at,
                updated_at=fwd_msg.created_at,
            )
            _auto_unarchive_recipients(conv.id, user.id)
            created_messages.append(fwd_msg.id)

    hydrated = list(
        Message.objects.filter(id__in=created_messages)
        .select_related("sender", "reply_to", "reply_to__sender")
        .prefetch_related("receipts", "attachments", "reactions__user")
        .order_by("created_at")
    )

    for msg in hydrated:
        unmuted_recipients = list(
            ConversationParticipant.objects.filter(
                conversation_id=msg.conversation_id,
                is_active=True,
                is_muted=False,
            )
            .exclude(user_id=user.id)
            .values_list("user_id", flat=True)
        )
        preview = msg.content[:120] if msg.content else _attachment_preview_label(msg.message_type, len(source_attachments))
        chat_label = msg.conversation.title if msg.conversation.type == Conversation.Type.GROUP else user.username
        for uid in unmuted_recipients:
            if not is_blocked_between(user.id, uid):
                queue_notification(
                    recipient_id=uid,
                    actor_id=user.id,
                    notification_type=Notification.Type.NEW_MESSAGE,
                    title=f"Forwarded message from {chat_label}",
                    body=preview,
                    data={
                        "conversation_id": str(msg.conversation_id),
                        "message_id": str(msg.id),
                    },
                    dedupe_key=f"new_msg:{msg.id}:{uid}",
                )

    return hydrated


def _require_pin_permission(membership: ConversationParticipant) -> None:
    conv = membership.conversation
    if conv.type == Conversation.Type.DIRECT:
        _ensure_direct_chat_unblocked(conv, membership.user_id)
        return
    if membership.role not in (
        ConversationParticipant.Role.OWNER,
        ConversationParticipant.Role.ADMIN,
    ):
        raise PermissionDenied("Only group owners or admins can pin or unpin messages.")


def pin_message(user, conversation_id, message_id) -> PinnedMessage:
    membership = get_active_membership(conversation_id, user.id)
    _require_pin_permission(membership)

    message = (
        Message.objects.filter(
            id=message_id,
            conversation_id=conversation_id,
            deleted_for_everyone_at__isnull=True,
        )
        .first()
    )
    if not message:
        raise NotFound("Message not found in this conversation.")

    if MessageHiddenForUser.objects.filter(message=message, user=user).exists():
        raise NotFound("Message not found in this conversation.")

    pin_obj, _ = PinnedMessage.objects.get_or_create(
        conversation_id=conversation_id,
        message=message,
        defaults={"pinned_by": user},
    )
    return PinnedMessage.objects.select_related(
        "pinned_by",
        "message",
        "message__sender",
        "message__reply_to",
        "message__reply_to__sender",
    ).prefetch_related(
        "message__receipts",
        "message__attachments",
        "message__reactions__user",
    ).get(id=pin_obj.id)


def unpin_message(user, conversation_id, message_id) -> None:
    membership = get_active_membership(conversation_id, user.id)
    _require_pin_permission(membership)

    deleted, _ = PinnedMessage.objects.filter(
        conversation_id=conversation_id,
        message_id=message_id,
    ).delete()
    if not deleted:
        raise NotFound("Pinned message not found.")

ALLOWED_MESSAGE_REACTION_EMOJIS = {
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


def react_to_message(user, message_id, emoji: str) -> Message:
    clean_emoji = (emoji or "").strip()
    if clean_emoji not in ALLOWED_MESSAGE_REACTION_EMOJIS:
        raise ValidationError(
            {
                "emoji": f"Unsupported reaction emoji. Allowed: {' '.join(sorted(ALLOWED_MESSAGE_REACTION_EMOJIS))}"
            }
        )

    message, membership = get_authorized_message(user, message_id)
    if message.is_deleted_for_everyone:
        raise ValidationError({"detail": "Cannot react to a deleted message."})

    _ensure_direct_chat_unblocked(membership.conversation, user.id)

    MessageReaction.objects.update_or_create(
        message=message,
        user=user,
        defaults={"emoji": clean_emoji},
    )

    if message.sender_id and message.sender_id != user.id:
        sender_membership = ConversationParticipant.objects.filter(
            conversation_id=message.conversation_id,
            user_id=message.sender_id,
            is_active=True,
        ).first()
        if (
            sender_membership
            and not sender_membership.is_muted
            and not is_blocked_between(user.id, message.sender_id)
        ):
            preview = (
                message.content[:100]
                if message.content
                else _attachment_preview_label(
                    message.message_type, message.attachments.count()
                )
            )
            queue_notification(
                recipient_id=message.sender_id,
                actor_id=user.id,
                notification_type=Notification.Type.MESSAGE_REACTION,
                title=f"{user.username} reacted {clean_emoji} to your message",
                body=preview,
                data={
                    "conversation_id": str(message.conversation_id),
                    "message_id": str(message.id),
                    "emoji": clean_emoji,
                },
                dedupe_key=f"msg_react:{message.id}:{user.id}:{clean_emoji}",
            )

    refreshed, _ = get_authorized_message(user, message.id)
    return refreshed


def remove_message_reaction(user, message_id) -> Message:
    message, _ = get_authorized_message(user, message_id)
    MessageReaction.objects.filter(message=message, user=user).delete()
    refreshed, _ = get_authorized_message(user, message.id)
    return refreshed


def forward_message_to_conversations(
    sender,
    message_id,
    target_conversation_ids: list,
) -> list[Message]:
    source_msg, _ = get_authorized_message(sender, message_id)
    if source_msg.is_deleted_for_everyone:
        raise ValidationError({"detail": "Deleted messages cannot be forwarded."})

    unique_target_ids = []
    seen = set()
    for cid in target_conversation_ids:
        cid_str = str(cid)
        if cid_str not in seen:
            seen.add(cid_str)
            unique_target_ids.append(cid)

    if not unique_target_ids:
        raise ValidationError({"conversation_ids": "Select at least one conversation."})

    target_memberships = []
    for cid in unique_target_ids:
        membership = get_active_membership(cid, sender.id)
        _ensure_direct_chat_unblocked(membership.conversation, sender.id)
        target_memberships.append(membership)

    source_attachments = list(source_msg.attachments.all())
    forward_meta = {
        "forwarded": True,
        "forwarded_from": {
            "original_message_id": str(source_msg.id),
            "original_sender_id": source_msg.sender_id,
            "original_sender_username": (
                source_msg.sender.username if source_msg.sender else None
            ),
        },
    }

    created_messages = []
    with transaction.atomic():
        for membership in target_memberships:
            conv = membership.conversation
            new_msg = Message.objects.create(
                conversation=conv,
                sender=sender,
                message_type=source_msg.message_type,
                content=source_msg.content,
                metadata=forward_meta,
            )

            if source_attachments:
                MessageAttachment.objects.bulk_create(
                    [
                        MessageAttachment(
                            message=new_msg,
                            attachment_type=att.attachment_type,
                            file=att.file.name,
                            file_name=att.file_name,
                            file_size=att.file_size,
                            mime_type=att.mime_type,
                            width=att.width,
                            height=att.height,
                            duration_seconds=att.duration_seconds,
                            waveform=att.waveform,
                        )
                        for att in source_attachments
                    ]
                )

            recipient_ids = list(
                ConversationParticipant.objects.filter(
                    conversation=conv,
                    is_active=True,
                )
                .exclude(user_id=sender.id)
                .values_list("user_id", flat=True)
            )
            if recipient_ids:
                MessageReceipt.objects.bulk_create(
                    [
                        MessageReceipt(message=new_msg, user_id=uid)
                        for uid in recipient_ids
                    ]
                )

            Conversation.objects.filter(id=conv.id).update(
                last_message_at=new_msg.created_at,
                updated_at=new_msg.created_at,
            )
            _auto_unarchive_recipients(conv.id, sender.id)
            created_messages.append(new_msg)

    hydrated = list(
        Message.objects.filter(id__in=[m.id for m in created_messages])
        .select_related("sender", "reply_to", "reply_to__sender")
        .prefetch_related("receipts", "attachments", "reactions__user")
    )
    by_id = {m.id: m for m in hydrated}
    ordered = [by_id[m.id] for m in created_messages if m.id in by_id]

    for msg in ordered:
        conv = next(
            (m.conversation for m in target_memberships if m.conversation_id == msg.conversation_id),
            None,
        )
        unmuted_recipients = list(
            ConversationParticipant.objects.filter(
                conversation_id=msg.conversation_id,
                is_active=True,
                is_muted=False,
            )
            .exclude(user_id=sender.id)
            .values_list("user_id", flat=True)
        )
        preview = (
            msg.content[:120]
            if msg.content
            else _attachment_preview_label(msg.message_type, len(source_attachments))
        )
        chat_label = (
            conv.title
            if (conv and conv.type == Conversation.Type.GROUP)
            else sender.username
        )
        for uid in unmuted_recipients:
            if not is_blocked_between(sender.id, uid):
                queue_notification(
                    recipient_id=uid,
                    actor_id=sender.id,
                    notification_type=Notification.Type.NEW_MESSAGE,
                    title=f"Forwarded message from {chat_label}",
                    body=preview,
                    data={
                        "conversation_id": str(msg.conversation_id),
                        "message_id": str(msg.id),
                    },
                    dedupe_key=f"new_msg:{msg.id}:{uid}",
                )

    return ordered


def _require_pin_permission(membership: ConversationParticipant) -> None:
    if membership.conversation.type == Conversation.Type.DIRECT:
        _ensure_direct_chat_unblocked(membership.conversation, membership.user_id)
        return

    if membership.role not in (
        ConversationParticipant.Role.OWNER,
        ConversationParticipant.Role.ADMIN,
    ):
        raise PermissionDenied("Only group owners or admins can pin or unpin messages.")


def list_pinned_messages(user, conversation_id):
    get_active_membership(conversation_id, user.id)
    hidden_ids = MessageHiddenForUser.objects.filter(
        user=user,
        message__conversation_id=conversation_id,
    ).values_list("message_id", flat=True)

    return (
        PinnedMessage.objects.filter(
            conversation_id=conversation_id,
            message__deleted_for_everyone_at__isnull=True,
        )
        .exclude(message_id__in=hidden_ids)
        .select_related(
            "pinned_by",
            "message",
            "message__sender",
            "message__reply_to",
            "message__reply_to__sender",
        )
        .prefetch_related(
            "message__receipts",
            "message__attachments",
            "message__reactions__user",
        )
        .order_by("-pinned_at")
    )

def pin_message(user, conversation_id, message_id) -> tuple[PinnedMessage, bool]:
    membership = get_active_membership(conversation_id, user.id)
    _require_pin_permission(membership)

    message = Message.objects.filter(
        id=message_id,
        conversation_id=conversation_id,
    ).first()
    if not message:
        raise NotFound("Message not found in this conversation.")
    if message.is_deleted_for_everyone:
        raise ValidationError({"detail": "Deleted messages cannot be pinned."})
    if MessageHiddenForUser.objects.filter(message=message, user=user).exists():
        raise NotFound("Message not found in this conversation.")

    pin_obj, created = PinnedMessage.objects.get_or_create(
        conversation_id=conversation_id,
        message=message,
        defaults={"pinned_by": user},
    )
    pin_obj = (
        PinnedMessage.objects.select_related(
            "pinned_by",
            "message",
            "message__sender",
            "message__reply_to",
            "message__reply_to__sender",
        )
        .prefetch_related(
            "message__receipts",
            "message__attachments",
            "message__reactions__user",
        )
        .get(id=pin_obj.id)
    )
    return pin_obj, created

def unpin_message(user, conversation_id, message_id) -> None:
    membership = get_active_membership(conversation_id, user.id)
    _require_pin_permission(membership)

    deleted, _ = PinnedMessage.objects.filter(
        conversation_id=conversation_id,
        message_id=message_id,
    ).delete()
    if not deleted:
        raise NotFound("Pinned message not found.")

def search_messages(
    user,
    query_text: str = "",
    conversation_id=None,
    sender_id: int | None = None,
    message_type: str | None = None,
    has_attachment: bool | None = None,
    date_from=None,
    date_to=None,
):
    if conversation_id is not None:
        get_active_membership(conversation_id, user.id)
        allowed_conv_ids = [conversation_id]
    else:
        allowed_conv_ids = list(
            ConversationParticipant.objects.filter(
                user=user,
                is_active=True,
            ).values_list("conversation_id", flat=True)
        )

    if not allowed_conv_ids:
        return Message.objects.none()

    hidden_ids = MessageHiddenForUser.objects.filter(
        user=user,
        message__conversation_id__in=allowed_conv_ids,
    ).values_list("message_id", flat=True)

    qs = (
        Message.objects.filter(
            conversation_id__in=allowed_conv_ids,
            deleted_for_everyone_at__isnull=True,
        )
        .exclude(id__in=hidden_ids)
        .select_related("conversation", "sender", "reply_to", "reply_to__sender")
        .prefetch_related("receipts", "attachments", "reactions__user")
    )

    clean_q = (query_text or "").strip()
    if clean_q:
        qs = qs.filter(
            Q(content__icontains=clean_q)
            | Q(attachments__file_name__icontains=clean_q)
        ).distinct()

    if sender_id is not None:
        qs = qs.filter(sender_id=sender_id)

    if message_type:
        qs = qs.filter(message_type=message_type)

    if has_attachment is True:
        qs = qs.filter(attachments__isnull=False).distinct()
    elif has_attachment is False:
        qs = qs.filter(attachments__isnull=True)

    if date_from is not None:
        qs = qs.filter(created_at__gte=date_from)
    if date_to is not None:
        qs = qs.filter(created_at__lte=date_to)

    return qs.order_by("-created_at", "-id")

def get_conversation_media_gallery(user, conversation_id, category: str | None = None):
    get_active_membership(conversation_id, user.id)

    hidden_ids = MessageHiddenForUser.objects.filter(
        user=user,
        message__conversation_id=conversation_id,
    ).values_list("message_id", flat=True)

    qs = (
        MessageAttachment.objects.filter(
            message__conversation_id=conversation_id,
            message__deleted_for_everyone_at__isnull=True,
        )
        .exclude(message_id__in=hidden_ids)
        .select_related("message", "message__sender")
        .order_by("-created_at", "-id")
    )

    if category in ("image", "video", "document", "voice"):
        qs = qs.filter(attachment_type=category)

    return qs
