import logging
from datetime import timedelta
from celery import shared_task
from django.utils import timezone

from messaging.realtime import broadcast_to_user
from notifications.models import Notification
from notifications.tasks import queue_notification
from .models import ACTIVE_CALL_STATUSES, CallParticipant, CallSession
from .services import CALL_RING_TIMEOUT_SECONDS, broadcast_to_call_room

logger = logging.getLogger(__name__)

STALE_ACTIVE_CALL_HOURS = 6


@shared_task(
    bind=True,
    autoretry_for=(Exception,),
    retry_backoff=True,
    retry_kwargs={"max_retries": 3},
)
def cleanup_stale_calls_task(self):
    """
    Periodic cleanup task that:
    1. Marks unanswered ringing calls older than CALL_RING_TIMEOUT_SECONDS as `missed`
       and dispatches MISSED_CALL notifications.
    2. Closes abandoned active calls older than STALE_ACTIVE_CALL_HOURS.
    """
    now = timezone.now()
    ring_cutoff = now - timedelta(seconds=CALL_RING_TIMEOUT_SECONDS)
    missed_count = 0

    expired_ringing = list(
        CallSession.objects.select_related("initiator")
        .prefetch_related("participants")
        .filter(
            status__in=(CallSession.Status.INITIATING, CallSession.Status.RINGING),
            created_at__lte=ring_cutoff,
        )[:200]
    )

    for call in expired_ringing:
        call.status = CallSession.Status.MISSED
        call.ended_at = now
        call.end_reason = "no_answer_timeout"
        call.save(update_fields=["status", "ended_at", "end_reason", "updated_at"])

        CallParticipant.objects.filter(
            call_session=call,
            status__in=(CallParticipant.Status.INVITED, CallParticipant.Status.RINGING),
        ).update(status=CallParticipant.Status.MISSED, left_at=now, updated_at=now)

        payload = {
            "call_id": str(call.id),
            "conversation_id": str(call.conversation_id),
            "status": call.status,
            "duration_seconds": 0,
        }
        broadcast_to_call_room(call.id, "call.ended", payload)
        caller = call.initiator
        caller_name = (
            f"{caller.first_name} {caller.last_name}".strip() or caller.username
            if caller
            else "Someone"
        )
        for p in call.participants.all():
            broadcast_to_user(p.user_id, "call.ended", payload)
            if caller and p.user_id != caller.id:
                queue_notification(
                    recipient_id=p.user_id,
                    actor_id=caller.id,
                    notification_type=Notification.Type.MISSED_CALL,
                    title=f"Missed {call.call_type} call from {caller_name}",
                    body="Tap to view call history or call back.",
                    data={
                        "call_id": str(call.id),
                        "conversation_id": str(call.conversation_id),
                        "call_type": call.call_type,
                    },
                    dedupe_key=f"missed_call:{call.id}:{p.user_id}",
                )
        missed_count += 1

    stale_cutoff = now - timedelta(hours=STALE_ACTIVE_CALL_HOURS)
    stale_qs = CallSession.objects.filter(
        status__in=ACTIVE_CALL_STATUSES,
        created_at__lte=stale_cutoff,
    )
    stale_ids = list(stale_qs.values_list("id", flat=True))
    if stale_ids:
        stale_qs.update(
            status=CallSession.Status.ENDED,
            ended_at=now,
            end_reason="stale_session_timeout",
            updated_at=now,
        )
        CallParticipant.objects.filter(
            call_session_id__in=stale_ids,
            status=CallParticipant.Status.JOINED,
        ).update(
            status=CallParticipant.Status.LEFT,
            left_at=now,
            is_screen_sharing=False,
            updated_at=now,
        )

    return {
        "missed_calls_closed": missed_count,
        "stale_calls_closed": len(stale_ids),
    }

