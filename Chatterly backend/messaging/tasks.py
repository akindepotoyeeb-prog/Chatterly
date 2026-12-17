import logging
import os
from datetime import datetime, timedelta, timezone as dt_timezone
from celery import shared_task
from django.conf import settings
from django.core.files.storage import default_storage
from django.utils import timezone

from .models import MessageAttachment

logger = logging.getLogger(__name__)


def _walk_storage_files(prefix: str):
    """Recursively yield relative file paths inside default_storage under `prefix`."""
    try:
        dirs, files = default_storage.listdir(prefix)
    except OSError:
        return

    for fname in files:
        yield f"{prefix}/{fname}".lstrip("/")

    for dname in dirs:
        sub_prefix = f"{prefix}/{dname}".lstrip("/")
        yield from _walk_storage_files(sub_prefix)


@shared_task(
    bind=True,
    autoretry_for=(Exception,),
    retry_backoff=True,
    retry_kwargs={"max_retries": 3},
)
def cleanup_orphaned_message_media_task(self):
    """
    Idempotent, retry-safe background task that removes files in
    `message_attachments/` older than 24 hours that are no longer
    referenced by any MessageAttachment row in the database.
    """
    cutoff = timezone.now() - timedelta(hours=24)
    referenced_paths = set(
        MessageAttachment.objects.exclude(file="")
        .values_list("file", flat=True)
    )

    deleted_count = 0
    for rel_path in _walk_storage_files("message_attachments"):
        normalized = rel_path.replace("\\", "/")
        if normalized in referenced_paths:
            continue

        try:
            modified = default_storage.get_modified_time(normalized)
            if timezone.is_naive(modified):
                modified = modified.replace(tzinfo=dt_timezone.utc)
        except Exception:
            full_path = os.path.join(settings.MEDIA_ROOT, normalized)
            if not os.path.exists(full_path):
                continue
            modified = datetime.fromtimestamp(
                os.path.getmtime(full_path), tz=dt_timezone.utc
            )

        if modified <= cutoff and default_storage.exists(normalized):
            default_storage.delete(normalized)
            deleted_count += 1

    logger.info("Orphaned message media cleanup completed: deleted=%s", deleted_count)
    return {"deleted_orphaned_files": deleted_count}
