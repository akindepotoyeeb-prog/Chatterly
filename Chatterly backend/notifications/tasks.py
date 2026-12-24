import logging
import os
from celery import shared_task
from django.conf import settings
from django.db import transaction
from .services import create_notification

logger = logging.getLogger(__name__)


@shared_task(bind=True, max_retries=3, default_retry_delay=5)
def dispatch_notification_task(
    self,
    recipient_id: int,
    notification_type: str,
    title: str,
    body: str = "",
    actor_id: int | None = None,
    data: dict | None = None,
    dedupe_key: str | None = None,
):
    notification, created = create_notification(
        recipient_id=recipient_id,
        notification_type=notification_type,
        title=title,
        body=body,
        actor_id=actor_id,
        data=data,
        dedupe_key=dedupe_key,
    )
    return {
        "notification_id": str(notification.id) if notification else None,
        "created": created,
    }


def queue_notification(
    recipient_id: int,
    notification_type: str,
    title: str,
    body: str = "",
    actor_id: int | None = None,
    data: dict | None = None,
    dedupe_key: str | None = None,
) -> None:
    payload = {
        "recipient_id": recipient_id,
        "notification_type": notification_type,
        "title": title,
        "body": body,
        "actor_id": actor_id,
        "data": data or {},
        "dedupe_key": dedupe_key,
    }

    def _dispatch():
        use_broker = (
            os.getenv("CELERY_USE_BROKER", "False").strip().lower() == "true"
            and bool(getattr(settings, "CELERY_BROKER_URL", None))
        )
        if use_broker or getattr(settings, "CELERY_TASK_ALWAYS_EAGER", False):
            try:
                dispatch_notification_task.delay(**payload)
                return
            except Exception:
                logger.debug("Celery broker unavailable; creating notification synchronously.")
        create_notification(**payload)

    if getattr(settings, "CELERY_TASK_ALWAYS_EAGER", False):
        _dispatch()
    else:
        transaction.on_commit(_dispatch)
