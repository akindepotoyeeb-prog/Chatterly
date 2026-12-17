import logging
from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.db import IntegrityError
from django.utils import timezone
from rest_framework.exceptions import NotFound

from messaging.realtime import user_group_name
from .models import Notification
from django.conf import settings

logger = logging.getLogger(__name__)

def serialize_notification_payload(notification: Notification) -> dict:
    actor_data = None
    if notification.actor:
        actor_data = {
            "id": notification.actor.id,
            "username": notification.actor.username,
            "first_name": notification.actor.first_name,
            "last_name": notification.actor.last_name,
        }
    return {
        "id": str(notification.id),
        "type": notification.type,
        "title": notification.title,
        "body": notification.body,
        "data": notification.data,
        "actor": actor_data,
        "is_read": notification.is_read,
        "read_at": notification.read_at.isoformat() if notification.read_at else None,
        "created_at": notification.created_at.isoformat(),
    }

def push_realtime_notification(notification: Notification) -> None:
    if getattr(settings, "CELERY_TASK_ALWAYS_EAGER", False):
        return
    try:
        channel_layer = get_channel_layer()
        if channel_layer is None:
            return
        async_to_sync(channel_layer.group_send)(
            user_group_name(notification.recipient_id),
            {
                "type": "user.broadcast",
                "event": "notification.new",
                "data": serialize_notification_payload(notification),
            },
        )
    except Exception:
        logger.debug("Realtime notification push skipped or unavailable.", exc_info=True)

def create_notification(
    recipient_id: int,
    notification_type: str,
    title: str,
    body: str = "",
    actor_id: int | None = None,
    data: dict | None = None,
    dedupe_key: str | None = None,
) -> tuple[Notification | None, bool]:
    if actor_id is not None and int(actor_id) == int(recipient_id):
        return None, False

    if dedupe_key:
        existing = Notification.objects.select_related("actor").filter(
            recipient_id=recipient_id,
            dedupe_key=dedupe_key,
        ).first()
        if existing:
            return existing, False

    try:
        notification = Notification.objects.create(
            recipient_id=recipient_id,
            actor_id=actor_id,
            type=notification_type,
            title=title[:160],
            body=body,
            data=data or {},
            dedupe_key=dedupe_key,
        )
    except IntegrityError:
        if dedupe_key:
            existing = Notification.objects.select_related("actor").filter(
                recipient_id=recipient_id,
                dedupe_key=dedupe_key,
            ).first()
            return existing, False
        raise

    notification = Notification.objects.select_related("actor").get(id=notification.id)
    push_realtime_notification(notification)
    return notification, True

def mark_notification_read(user, notification_id) -> Notification:
    notification = Notification.objects.select_related("actor").filter(
        id=notification_id,
        recipient=user,
    ).first()
    if not notification:
        raise NotFound("Notification not found.")

    if not notification.is_read:
        notification.is_read = True
        notification.read_at = timezone.now()
        notification.save(update_fields=["is_read", "read_at"])
    return notification

def mark_all_notifications_read(user) -> int:
    now = timezone.now()
    return Notification.objects.filter(
        recipient=user,
        is_read=False,
    ).update(is_read=True, read_at=now)
