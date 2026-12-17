import logging
from datetime import timedelta
from celery import shared_task
from django.utils import timezone

from .models import Status
from .services import delete_status_media_safely

logger = logging.getLogger(__name__)

# Retain expired metadata rows for 24h after expiration before hard-purging,
# while media files are cleaned up immediately once expired or deleted.
EXPIRED_RECORD_RETENTION_HOURS = 24


@shared_task(
    bind=True,
    autoretry_for=(Exception,),
    retry_backoff=True,
    retry_kwargs={"max_retries": 3},
)
def cleanup_expired_statuses_task(self):
    """
    Idempotent, retry-safe periodic task that:
    1. Deletes media files from storage for expired or soft-deleted statuses
       that have not yet had media_cleaned_at populated.
    2. Purges expired/deleted Status records (and cascading views/reactions/audience)
       once past the retention window.
    """
    now = timezone.now()
    media_cleaned_count = 0

    uncleaned_qs = (
        Status.objects.expired_or_deleted(now)
        .filter(media_cleaned_at__isnull=True)
        .order_by("expires_at")[:500]
    )
    for status_obj in uncleaned_qs:
        if delete_status_media_safely(status_obj):
            media_cleaned_count += 1

    purge_cutoff = now - timedelta(hours=EXPIRED_RECORD_RETENTION_HOURS)
    stale_qs = Status.objects.filter(
        media_cleaned_at__isnull=False,
        expires_at__lte=purge_cutoff,
    )
    purged_rows, _ = stale_qs.delete()

    logger.info(
        "Status cleanup completed: media_cleaned=%s, purged_rows=%s",
        media_cleaned_count,
        purged_rows,
    )
    return {
        "media_cleaned": media_cleaned_count,
        "purged_rows": purged_rows,
    }
