from datetime import timedelta
from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError

from conversations.models import Conversation, ConversationParticipant
from conversations.services import get_active_membership
from friends.services import are_friends, is_blocked_between
from messaging.realtime import broadcast_to_user
from notifications.models import Notification
from notifications.tasks import queue_notification

from accounts.privacy import can_view_field, get_or_create_privacy_settings

from .models import (
    ACTIVE_CALL_STATUSES,
    TERMINAL_CALL_STATUSES,
    CallParticipant,
    CallSession,
)
from .webrtc import build_ice_servers_payload, issue_livekit_participant_token

CALL_RING_TIMEOUT_SECONDS = 45
MAX_GROUP_CALL_PARTICIPANTS = int(getattr(settings, "CALL_MAX_GROUP_PARTICIPANTS", 12))


def call_room_group_name(call_id) -> str:
    return f"call_{call_id}"


def broadcast_to_call_room(call_id, event_type: str, payload: dict) -> None:
    from asgiref.sync import async_to_sync
    from channels.layers import get_channel_layer

    channel_layer = get_channel_layer()
    if channel_layer is None:
        return
    async_to_sync(channel_layer.group_send)(
        call_room_group_name(call_id),
        {
            "type": "call.broadcast",
            "event": event_type,
            "data": payload,
        },
    )


def _hydrate_call(call_id) -> CallSession:
    return (
        CallSession.objects.select_related("conversation", "initiator")
        .prefetch_related("participants__user__privacy_settings")
        .get(id=call_id)
    )


def get_authorized_call(user, call_id) -> tuple[CallSession, CallParticipant]:
    call = (
        CallSession.objects.select_related("conversation", "initiator")
        .prefetch_related("participants__user__privacy_settings")
        .filter(id=call_id)
        .first()
    )
    if not call:
        raise NotFound("Call session not found.")

    get_active_membership(call.conversation_id, user.id)

    participant = next(
        (p for p in call.participants.all() if p.user_id == user.id),
        None,
    )
    if not participant:
        if call.call_scope == CallSession.CallScope.GROUP and call.is_live:
            participant = CallParticipant.objects.create(
                call_session=call,
                user=user,
                role=CallParticipant.Role.PARTICIPANT,
                status=CallParticipant.Status.INVITED,
                is_camera_on=(call.call_type == CallSession.CallType.VIDEO),
            )
            call = _hydrate_call(call.id)
        else:
            raise NotFound("Call session not found.")

    return call, participant


def _user_has_other_live_call(user_id: int, exclude_call_id=None) -> bool:
    qs = CallParticipant.objects.filter(
        user_id=user_id,
        status__in=(
            CallParticipant.Status.JOINED,
            CallParticipant.Status.RINGING,
        ),
        call_session__status__in=ACTIVE_CALL_STATUSES,
    )
    if exclude_call_id:
        qs = qs.exclude(call_session_id=exclude_call_id)
    return qs.exists()


def initiate_call(initiator, conversation_id, call_type: str = "voice") -> CallSession:
    if call_type not in (CallSession.CallType.VOICE, CallSession.CallType.VIDEO):
        raise ValidationError({"call_type": "Call type must be 'voice' or 'video'."})

    membership = get_active_membership(conversation_id, initiator.id)
    conversation = membership.conversation

    active_members = list(
        ConversationParticipant.objects.select_related("user")
        .filter(conversation=conversation, is_active=True)
    )
    other_members = [m for m in active_members if m.user_id != initiator.id]

    if not other_members:
        raise ValidationError({"detail": "No other active participants in this conversation."})

    if conversation.type == Conversation.Type.DIRECT:
        target = other_members[0].user
        if is_blocked_between(initiator.id, target.id):
            raise PermissionDenied("You cannot call this user.")
        is_friend = are_friends(initiator.id, target.id)
        target_privacy = get_or_create_privacy_settings(target)
        if not can_view_field(target_privacy.who_can_call, False, is_friend):
            raise PermissionDenied("This user is not accepting calls.")
        if not is_friend and target_privacy.who_can_call != "everyone":
            raise PermissionDenied("You must be accepted friends to call this user.")

        if not are_friends(initiator.id, target.id):
            raise PermissionDenied("You must be accepted friends to call this user.")
    else:
        if len(active_members) > MAX_GROUP_CALL_PARTICIPANTS:
            raise ValidationError(
                {"detail": f"Group calls support up to {MAX_GROUP_CALL_PARTICIPANTS} participants."}
            )

    if _user_has_other_live_call(initiator.id):
        raise ValidationError({"detail": "You are already in another active or ringing call."})

    now = timezone.now()
    call_scope = (
        CallSession.CallScope.DIRECT
        if conversation.type == Conversation.Type.DIRECT
        else CallSession.CallScope.GROUP
    )

    try:
        with transaction.atomic():
            existing_live = (
                CallSession.objects.select_for_update()
                .filter(conversation=conversation, status__in=ACTIVE_CALL_STATUSES)
                .first()
            )
            if existing_live:
                raise ValidationError(
                    {
                        "detail": "A call is already active in this conversation.",
                        "active_call_id": str(existing_live.id),
                    }
                )

            call = CallSession.objects.create(
                conversation=conversation,
                initiator=initiator,
                call_type=call_type,
                call_scope=call_scope,
                status=CallSession.Status.RINGING,
                answered_at=now if call_scope == CallSession.CallScope.GROUP else None,
            )
            if call_scope == CallSession.CallScope.GROUP:
                call.sfu_room_name = f"chatterly_call_{call.id.hex}"
                call.save(update_fields=["sfu_room_name"])

            participant_rows = [
                CallParticipant(
                    call_session=call,
                    user=initiator,
                    role=CallParticipant.Role.HOST,
                    status=CallParticipant.Status.JOINED,
                    joined_at=now,
                    is_muted=False,
                    is_camera_on=(call_type == CallSession.CallType.VIDEO),
                )
            ]

            busy_recipients = []
            for member in other_members:
                if is_blocked_between(initiator.id, member.user_id):
                    continue
                is_busy = _user_has_other_live_call(member.user_id, exclude_call_id=call.id)
                if is_busy:
                    busy_recipients.append(member.user_id)
                participant_rows.append(
                    CallParticipant(
                        call_session=call,
                        user=member.user,
                        role=CallParticipant.Role.PARTICIPANT,
                        status=(
                            CallParticipant.Status.BUSY
                            if is_busy
                            else CallParticipant.Status.RINGING
                        ),
                        is_camera_on=(call_type == CallSession.CallType.VIDEO),
                    )
                )

            CallParticipant.objects.bulk_create(participant_rows)

            # In a 1-to-1 direct call, if the sole recipient is busy, end immediately with status=busy/ended
            if (
                call_scope == CallSession.CallScope.DIRECT
                and len(busy_recipients) == len(other_members)
            ):
                call.status = CallSession.Status.ENDED
                call.ended_at = now
                call.end_reason = "recipient_busy"
                call.save(update_fields=["status", "ended_at", "end_reason"])
    except IntegrityError as exc:
        raise ValidationError({"detail": "A call is already active in this conversation."}) from exc

    hydrated = _hydrate_call(call.id)

    if hydrated.is_live:
        caller_name = f"{initiator.first_name} {initiator.last_name}".strip() or initiator.username
        conv_title = conversation.title if conversation.type == Conversation.Type.GROUP else caller_name
        for p in hydrated.participants.all():
            if p.user_id == initiator.id or p.status != CallParticipant.Status.RINGING:
                continue
            broadcast_to_user(
                p.user_id,
                "call.incoming",
                {
                    "call_id": str(hydrated.id),
                    "conversation_id": str(conversation.id),
                    "conversation_title": conv_title,
                    "call_type": hydrated.call_type,
                    "call_scope": hydrated.call_scope,
                    "caller": {
                        "id": initiator.id,
                        "username": initiator.username,
                        "first_name": initiator.first_name,
                        "last_name": initiator.last_name,
                    },
                    "created_at": hydrated.created_at.isoformat(),
                },
            )
            queue_notification(
                recipient_id=p.user_id,
                actor_id=initiator.id,
                notification_type=Notification.Type.INCOMING_CALL,
                title=f"Incoming {hydrated.call_type} call from {caller_name}",
                body=conv_title,
                data={
                    "call_id": str(hydrated.id),
                    "conversation_id": str(conversation.id),
                    "call_type": hydrated.call_type,
                },
                dedupe_key=f"call_in:{hydrated.id}:{p.user_id}",
            )

    return hydrated


def accept_call(user, call_id) -> CallSession:
    now = timezone.now()
    with transaction.atomic():
        call = (
            CallSession.objects.select_for_update()
            .filter(id=call_id)
            .first()
        )
        if not call:
            raise NotFound("Call session not found.")

        get_active_membership(call.conversation_id, user.id)

        if call.status in TERMINAL_CALL_STATUSES:
            raise ValidationError({"detail": f"Cannot accept a call that is already {call.status}."})

        participant = (
            CallParticipant.objects.select_for_update()
            .filter(call_session=call, user=user)
            .first()
        )
        if not participant:
            if call.call_scope == CallSession.CallScope.GROUP:
                participant = CallParticipant.objects.create(
                    call_session=call,
                    user=user,
                    role=CallParticipant.Role.PARTICIPANT,
                    status=CallParticipant.Status.JOINED,
                    joined_at=now,
                    is_camera_on=(call.call_type == CallSession.CallType.VIDEO),
                )
            else:
                raise PermissionDenied("You are not a participant in this call.")
        else:
            if participant.status == CallParticipant.Status.REJECTED:
                raise ValidationError({"detail": "You already declined this call."})
            participant.status = CallParticipant.Status.JOINED
            if not participant.joined_at:
                participant.joined_at = now
            participant.left_at = None
            participant.save(update_fields=["status", "joined_at", "left_at", "updated_at"])

        if call.status in (CallSession.Status.INITIATING, CallSession.Status.RINGING):
            call.status = (
                CallSession.Status.ACTIVE
                if call.call_scope == CallSession.CallScope.GROUP
                else CallSession.Status.ACCEPTED
            )
            if not call.answered_at:
                call.answered_at = now
            call.save(update_fields=["status", "answered_at", "updated_at"])

    hydrated = _hydrate_call(call.id)
    event_payload = {
        "call_id": str(hydrated.id),
        "conversation_id": str(hydrated.conversation_id),
        "user_id": user.id,
        "username": user.username,
        "status": hydrated.status,
        "answered_at": hydrated.answered_at.isoformat() if hydrated.answered_at else None,
    }
    broadcast_to_call_room(hydrated.id, "call.accepted", event_payload)
    if hydrated.initiator_id and hydrated.initiator_id != user.id:
        broadcast_to_user(hydrated.initiator_id, "call.accepted", event_payload)
    return hydrated


def reject_call(user, call_id) -> CallSession:
    now = timezone.now()
    with transaction.atomic():
        call = CallSession.objects.select_for_update().filter(id=call_id).first()
        if not call:
            raise NotFound("Call session not found.")

        get_active_membership(call.conversation_id, user.id)
        participant = (
            CallParticipant.objects.select_for_update()
            .filter(call_session=call, user=user)
            .first()
        )
        if not participant:
            raise PermissionDenied("You are not a participant in this call.")

        if call.status in TERMINAL_CALL_STATUSES:
            return _hydrate_call(call.id)

        participant.status = CallParticipant.Status.REJECTED
        participant.left_at = now
        participant.save(update_fields=["status", "left_at", "updated_at"])

        if call.call_scope == CallSession.CallScope.DIRECT:
            call.status = CallSession.Status.REJECTED
            call.ended_at = now
            call.end_reason = "rejected"
            call.save(update_fields=["status", "ended_at", "end_reason", "updated_at"])

    hydrated = _hydrate_call(call.id)
    payload = {
        "call_id": str(hydrated.id),
        "conversation_id": str(hydrated.conversation_id),
        "user_id": user.id,
        "username": user.username,
        "status": hydrated.status,
    }
    broadcast_to_call_room(hydrated.id, "call.rejected", payload)
    if hydrated.initiator_id and hydrated.initiator_id != user.id:
        broadcast_to_user(hydrated.initiator_id, "call.rejected", payload)
    return hydrated


def cancel_call(user, call_id) -> CallSession:
    now = timezone.now()
    with transaction.atomic():
        call = CallSession.objects.select_for_update().filter(id=call_id).first()
        if not call:
            raise NotFound("Call session not found.")

        if call.initiator_id != user.id:
            raise PermissionDenied("Only the caller can cancel an outgoing call.")

        if call.status in TERMINAL_CALL_STATUSES:
            return _hydrate_call(call.id)

        if call.status not in (CallSession.Status.INITIATING, CallSession.Status.RINGING):
            raise ValidationError({"detail": "Call has already been answered; use end instead."})

        call.status = CallSession.Status.CANCELLED
        call.ended_at = now
        call.end_reason = "cancelled_by_caller"
        call.save(update_fields=["status", "ended_at", "end_reason", "updated_at"])

        CallParticipant.objects.filter(
            call_session=call,
            status__in=(CallParticipant.Status.INVITED, CallParticipant.Status.RINGING),
        ).update(status=CallParticipant.Status.MISSED, left_at=now, updated_at=now)

    hydrated = _hydrate_call(call.id)
    payload = {
        "call_id": str(hydrated.id),
        "conversation_id": str(hydrated.conversation_id),
        "status": hydrated.status,
    }
    broadcast_to_call_room(hydrated.id, "call.cancelled", payload)
    for p in hydrated.participants.all():
        if p.user_id != user.id:
            broadcast_to_user(p.user_id, "call.cancelled", payload)
    return hydrated


def join_group_call(user, call_id) -> CallSession:
    now = timezone.now()
    with transaction.atomic():
        call = CallSession.objects.select_for_update().filter(id=call_id).first()
        if not call:
            raise NotFound("Call session not found.")

        get_active_membership(call.conversation_id, user.id)
        if call.call_scope != CallSession.CallScope.GROUP:
            raise ValidationError({"detail": "Use accept for direct calls."})
        if not call.is_live:
            raise ValidationError({"detail": "This group call has already ended."})

        joined_count = CallParticipant.objects.filter(
            call_session=call,
            status=CallParticipant.Status.JOINED,
        ).count()
        if joined_count >= MAX_GROUP_CALL_PARTICIPANTS:
            raise ValidationError({"detail": "This group call has reached maximum capacity."})

        participant, _ = CallParticipant.objects.select_for_update().get_or_create(
            call_session=call,
            user=user,
            defaults={
                "role": CallParticipant.Role.PARTICIPANT,
                "status": CallParticipant.Status.JOINED,
                "joined_at": now,
                "is_camera_on": (call.call_type == CallSession.CallType.VIDEO),
            },
        )
        participant.status = CallParticipant.Status.JOINED
        if not participant.joined_at:
            participant.joined_at = now
        participant.left_at = None
        participant.save(update_fields=["status", "joined_at", "left_at", "updated_at"])

        if call.status != CallSession.Status.ACTIVE:
            call.status = CallSession.Status.ACTIVE
            if not call.answered_at:
                call.answered_at = now
            call.save(update_fields=["status", "answered_at", "updated_at"])

    hydrated = _hydrate_call(call.id)
    broadcast_to_call_room(
        hydrated.id,
        "call.participant_joined",
        {
            "call_id": str(hydrated.id),
            "user_id": user.id,
            "username": user.username,
        },
    )
    return hydrated


def leave_group_call(user, call_id) -> CallSession:
    now = timezone.now()
    with transaction.atomic():
        call = CallSession.objects.select_for_update().filter(id=call_id).first()
        if not call:
            raise NotFound("Call session not found.")

        get_active_membership(call.conversation_id, user.id)
        participant = (
            CallParticipant.objects.select_for_update()
            .filter(call_session=call, user=user)
            .first()
        )
        if not participant:
            raise NotFound("Call participant not found.")

        if call.call_scope == CallSession.CallScope.DIRECT:
            return end_call(user, call_id, reason="ended_by_participant")

        participant.status = CallParticipant.Status.LEFT
        participant.left_at = now
        participant.is_screen_sharing = False
        participant.save(update_fields=["status", "left_at", "is_screen_sharing", "updated_at"])

        remaining_joined = CallParticipant.objects.filter(
            call_session=call,
            status=CallParticipant.Status.JOINED,
        ).count()
        if remaining_joined == 0 and call.is_live:
            call.status = CallSession.Status.ENDED
            call.ended_at = now
            call.end_reason = "all_participants_left"
            call.save(update_fields=["status", "ended_at", "end_reason", "updated_at"])

    hydrated = _hydrate_call(call.id)
    broadcast_to_call_room(
        hydrated.id,
        "call.participant_left",
        {
            "call_id": str(hydrated.id),
            "user_id": user.id,
            "username": user.username,
            "call_status": hydrated.status,
        },
    )
    return hydrated


def end_call(user, call_id, reason: str = "ended") -> CallSession:
    now = timezone.now()
    missed_user_ids = []
    with transaction.atomic():
        call = CallSession.objects.select_for_update().filter(id=call_id).first()
        if not call:
            raise NotFound("Call session not found.")

        membership = get_active_membership(call.conversation_id, user.id)
        participant = (
            CallParticipant.objects.select_for_update()
            .filter(call_session=call, user=user)
            .first()
        )
        if not participant:
            raise PermissionDenied("You are not a participant in this call.")

        if call.call_scope == CallSession.CallScope.GROUP:
            is_host = call.initiator_id == user.id
            is_group_admin = membership.role in (
                ConversationParticipant.Role.OWNER,
                ConversationParticipant.Role.ADMIN,
            )
            if not is_host and not is_group_admin:
                return leave_group_call(user, call_id)

        if call.status in TERMINAL_CALL_STATUSES:
            return _hydrate_call(call.id)

        was_unanswered = call.answered_at is None
        call.status = CallSession.Status.MISSED if was_unanswered else CallSession.Status.ENDED
        call.ended_at = now
        call.end_reason = reason
        call.save(update_fields=["status", "ended_at", "end_reason", "updated_at"])

        CallParticipant.objects.filter(
            call_session=call,
            status=CallParticipant.Status.JOINED,
        ).update(
            status=CallParticipant.Status.LEFT,
            left_at=now,
            is_screen_sharing=False,
            updated_at=now,
        )

        unanswered_qs = CallParticipant.objects.filter(
            call_session=call,
            status__in=(CallParticipant.Status.INVITED, CallParticipant.Status.RINGING),
        )
        missed_user_ids = list(unanswered_qs.values_list("user_id", flat=True))
        if missed_user_ids:
            unanswered_qs.update(
                status=CallParticipant.Status.MISSED,
                left_at=now,
                updated_at=now,
            )

    hydrated = _hydrate_call(call.id)
    payload = {
        "call_id": str(hydrated.id),
        "conversation_id": str(hydrated.conversation_id),
        "ended_by_id": user.id,
        "status": hydrated.status,
        "duration_seconds": hydrated.duration_seconds,
    }
    broadcast_to_call_room(hydrated.id, "call.ended", payload)
    for p in hydrated.participants.all():
        broadcast_to_user(p.user_id, "call.ended", payload)

    caller = hydrated.initiator
    if caller:
        caller_name = f"{caller.first_name} {caller.last_name}".strip() or caller.username
        for uid in missed_user_ids:
            if uid != caller.id:
                queue_notification(
                    recipient_id=uid,
                    actor_id=caller.id,
                    notification_type=Notification.Type.MISSED_CALL,
                    title=f"Missed {hydrated.call_type} call from {caller_name}",
                    body="Tap to view call history or call back.",
                    data={
                        "call_id": str(hydrated.id),
                        "conversation_id": str(hydrated.conversation_id),
                        "call_type": hydrated.call_type,
                    },
                    dedupe_key=f"missed_call:{hydrated.id}:{uid}",
                )

    return hydrated


def get_call_history_for_user(user, direction: str = "all", call_type: str = ""):
    qs = (
        CallParticipant.objects.filter(user=user)
        .select_related(
            "call_session",
            "call_session__conversation",
            "call_session__initiator",
        )
        .prefetch_related("call_session__participants__user__privacy_settings")
        .order_by("-created_at")
    )

    if direction == "incoming":
        qs = qs.exclude(call_session__initiator_id=user.id)
    elif direction == "outgoing":
        qs = qs.filter(call_session__initiator_id=user.id)
    elif direction == "missed":
        qs = qs.filter(
            status=CallParticipant.Status.MISSED,
        ).exclude(call_session__initiator_id=user.id)

    if call_type in (CallSession.CallType.VOICE, CallSession.CallType.VIDEO):
        qs = qs.filter(call_session__call_type=call_type)

    return qs


def build_session_connection_bundle(call: CallSession, user) -> dict:
    bundle = {
        "webrtc": build_ice_servers_payload(user.id),
        "sfu": None,
    }
    if call.call_scope == CallSession.CallScope.GROUP and call.is_live:
        bundle["sfu"] = issue_livekit_participant_token(call, user)
    return bundle

