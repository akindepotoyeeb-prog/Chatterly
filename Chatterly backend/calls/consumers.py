import uuid
from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from rest_framework.exceptions import APIException

from calls.models import CallParticipant, CallSession
from calls.services import (
    accept_call,
    call_room_group_name,
    cancel_call,
    end_call,
    get_authorized_call,
    join_group_call,
    leave_group_call,
    reject_call,
)
from friends.services import is_blocked_between

WS_CLOSE_UNAUTHORIZED = 4401
WS_CLOSE_FORBIDDEN = 4403
MAX_SDP_CHARS = 32768

class CallConsumer(AsyncJsonWebsocketConsumer):
    """
    Session-scoped WebRTC signaling consumer for /ws/calls/<uuid:call_id>/.
    Enforces membership & block checks, stamps sender_id server-side to prevent
    impersonation, and never persists transient SDP or ICE candidate payloads.
    """

    async def connect(self):
        user = self.scope.get("user")
        if not user or not user.is_authenticated:
            await self.close(code=WS_CLOSE_UNAUTHORIZED)
            return

        raw_call_id = self.scope["url_route"]["kwargs"].get("call_id")
        try:
            self.call_id = str(uuid.UUID(str(raw_call_id)))
        except (ValueError, TypeError):
            await self.close(code=WS_CLOSE_FORBIDDEN)
            return

        authorized = await self._authorize_call_socket(user, self.call_id)
        if not authorized:
            await self.close(code=WS_CLOSE_FORBIDDEN)
            return

        self.user = user
        self.room_group = call_room_group_name(self.call_id)
        await self.channel_layer.group_add(self.room_group, self.channel_name)
        await self.accept()

        await self.send_json(
            {
                "event": "call.ready",
                "data": {
                    "call_id": self.call_id,
                    "user_id": self.user.id,
                },
            }
        )
        await self.channel_layer.group_send(
            self.room_group,
            {
                "type": "call.broadcast",
                "event": "call.peer_ready",
                "data": {
                    "call_id": self.call_id,
                    "user_id": self.user.id,
                },
            },
        )


    async def disconnect(self, close_code):
        if hasattr(self, "room_group"):
            await self.channel_layer.group_discard(self.room_group, self.channel_name)
        # if hasattr(self, "user") and hasattr(self, "call_id"):
        #     await self._cleanup_on_disconnect(self.user, self.call_id)

    async def receive_json(self, content, **kwargs):
        if not isinstance(content, dict):
            await self.send_json({"event": "error", "data": {"detail": "Invalid JSON payload."}})
            return

        action = (content.get("action") or "").strip()

        try:
            if action in ("call.offer", "call.answer"):
                sdp = content.get("sdp")
                if not isinstance(sdp, dict) or len(str(sdp)) > MAX_SDP_CHARS:
                    await self.send_json(
                        {"event": "error", "data": {"detail": "Invalid SDP payload."}}
                    )
                    return

                target_user_id = content.get("target_user_id")
                await self.channel_layer.group_send(
                    self.room_group,
                    {
                        "type": "call.broadcast",
                        "event": action,
                        "data": {
                            "call_id": self.call_id,
                            "sender_id": self.user.id,
                            "sender_username": self.user.username,
                            "target_user_id": int(target_user_id) if target_user_id else None,
                            "sdp": sdp,
                        },
                    },
                )
            elif action == "call.ice_candidate":
                candidate = content.get("candidate")
                if not isinstance(candidate, dict) or len(str(candidate)) > 8192:
                    await self.send_json(
                        {"event": "error", "data": {"detail": "Invalid ICE candidate payload."}}
                    )
                    return

                target_user_id = content.get("target_user_id")
                await self.channel_layer.group_send(
                    self.room_group,
                    {
                        "type": "call.broadcast",
                        "event": "call.ice_candidate",
                        "data": {
                            "call_id": self.call_id,
                            "sender_id": self.user.id,
                            "target_user_id": int(target_user_id) if target_user_id else None,
                            "candidate": candidate,
                        },
                    },
                )
            elif action == "call.media_state":
                state_payload = await self._update_media_state(content)
                await self.channel_layer.group_send(
                    self.room_group,
                    {
                        "type": "call.broadcast",
                        "event": "call.media_state",
                        "data": state_payload,
                    },
                )
            elif action == "call.screen_share":
                is_sharing = bool(content.get("is_screen_sharing"))
                state_payload = await self._update_screen_share(is_sharing)
                await self.channel_layer.group_send(
                    self.room_group,
                    {
                        "type": "call.broadcast",
                        "event": "call.screen_share",
                        "data": state_payload,
                    },
                )
            elif action == "call.accept":
                await database_sync_to_async(accept_call)(self.user, self.call_id)
            elif action == "call.reject":
                await database_sync_to_async(reject_call)(self.user, self.call_id)
            elif action == "call.cancel":
                await database_sync_to_async(cancel_call)(self.user, self.call_id)
            elif action == "call.end":
                await database_sync_to_async(end_call)(self.user, self.call_id)
            elif action == "call.join":
                await database_sync_to_async(join_group_call)(self.user, self.call_id)
            elif action == "call.leave":
                await database_sync_to_async(leave_group_call)(self.user, self.call_id)
            else:
                await self.send_json(
                    {
                        "event": "error",
                        "data": {"detail": f"Unsupported call action '{action}'."},
                    }
                )
        except APIException as exc:
            await self.send_json(
                {
                    "event": "error",
                    "data": {"action": action, "detail": exc.detail},
                }
            )
        except (ValueError, TypeError) as exc:
            await self.send_json(
                {
                    "event": "error",
                    "data": {"action": action, "detail": str(exc)},
                }
            )

    async def call_broadcast(self, event):
        data = event.get("data") or {}
        target_id = data.get("target_user_id")
        if target_id is not None and int(target_id) != int(self.user.id):
            return
        await self.send_json(
            {
                "event": event["event"],
                "data": data,
            }
        )

    @database_sync_to_async
    def _authorize_call_socket(self, user, call_id: str) -> bool:
        try:
            call, _ = get_authorized_call(user, call_id)
        except APIException:
            return False

        if not call.is_live:
            return False

        if call.call_scope == CallSession.CallScope.DIRECT:
            for p in call.participants.all():
                if p.user_id != user.id and is_blocked_between(user.id, p.user_id):
                    return False
        return True

    @database_sync_to_async
    def _update_media_state(self, payload: dict) -> dict:
        call, participant = get_authorized_call(self.user, self.call_id)
        updated_fields = ["updated_at"]
        if "is_muted" in payload:
            participant.is_muted = bool(payload["is_muted"])
            updated_fields.append("is_muted")
        if "is_camera_on" in payload:
            participant.is_camera_on = bool(payload["is_camera_on"])
            updated_fields.append("is_camera_on")
        participant.save(update_fields=updated_fields)

        if call.status == CallSession.Status.ACCEPTED:
            call.status = CallSession.Status.ACTIVE
            call.save(update_fields=["status", "updated_at"])

        return {
            "call_id": self.call_id,
            "user_id": self.user.id,
            "username": self.user.username,
            "is_muted": participant.is_muted,
            "is_camera_on": participant.is_camera_on,
        }

    @database_sync_to_async
    def _update_screen_share(self, is_sharing: bool) -> dict:
        _, participant = get_authorized_call(self.user, self.call_id)
        participant.is_screen_sharing = is_sharing
        participant.save(update_fields=["is_screen_sharing", "updated_at"])
        return {
            "call_id": self.call_id,
            "user_id": self.user.id,
            "username": self.user.username,
            "is_screen_sharing": participant.is_screen_sharing,
        }

    @database_sync_to_async
    def _cleanup_on_disconnect(self, user, call_id: str) -> None:
        call = CallSession.objects.filter(id=call_id).first()
        if not call or not call.is_live:
            return
        participant = CallParticipant.objects.filter(
            call_session=call,
            user=user,
            status=CallParticipant.Status.JOINED,
        ).first()
        if not participant:
            return
        try:
            if call.call_scope == CallSession.CallScope.GROUP:
                leave_group_call(user, call_id)
            else:
                end_call(user, call_id, reason="disconnected")
        except APIException:
          pass
