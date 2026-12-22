import time
import uuid
from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from django.utils import timezone
from rest_framework.exceptions import APIException

from accounts.privacy import can_view_field, get_or_create_privacy_settings
from conversations.models import Conversation, ConversationParticipant
from conversations.services import get_active_membership
from friends.services import are_friends, get_friend_ids, is_blocked_between
from messaging.realtime import conversation_group_name, user_group_name
from messaging.serializers import MessageSerializer
from messaging.services import (
    delete_message_for_everyone,
    edit_message,
    mark_conversation_delivered,
    mark_conversation_read,
    send_text_message,
    react_to_message,
    remove_message_reaction,
)

# Close codes
WS_CLOSE_UNAUTHORIZED = 4401
WS_CLOSE_FORBIDDEN = 4403


class PresenceConsumer(AsyncJsonWebsocketConsumer):
    """
    User-level real-time channel for online/offline presence, last-seen updates,
    and user-targeted notifications.
    """

    async def connect(self):
        user = self.scope.get("user")
        if not user or not user.is_authenticated:
            await self.close(code=WS_CLOSE_UNAUTHORIZED)
            return

        self.user = user
        self.user_group = user_group_name(user.id)
        await self.channel_layer.group_add(self.user_group, self.channel_name)
        await self.accept()

        now = await self._touch_last_seen(user.id)
        await self._notify_friends_presence(is_online=True, last_seen_at=now)
        await self.send_json(
            {
                "event": "presence.connected",
                "data": {"user_id": user.id, "last_seen_at": now.isoformat()},
            }
        )

    async def disconnect(self, close_code):
        if hasattr(self, "user") and self.user.is_authenticated:
            now = await self._touch_last_seen(self.user.id)
            await self._notify_friends_presence(is_online=False, last_seen_at=now)
            await self.channel_layer.group_discard(self.user_group, self.channel_name)

    async def receive_json(self, content, **kwargs):
        action = (content or {}).get("action")
        if action == "presence.ping":
            now = await self._touch_last_seen(self.user.id)
            await self.send_json(
                {
                    "event": "presence.pong",
                    "data": {"last_seen_at": now.isoformat()},
                }
            )
        else:
            await self.send_json(
                {
                    "event": "error",
                    "data": {"detail": "Unsupported presence action."},
                }
            )

    async def user_broadcast(self, event):
        await self.send_json(
            {
                "event": event["event"],
                "data": event["data"],
            }
        )

    @database_sync_to_async
    def _touch_last_seen(self, user_id: int):
        from django.contrib.auth import get_user_model

        User = get_user_model()
        now = timezone.now()
        User.objects.filter(id=user_id).update(last_seen_at=now)
        return now

    @database_sync_to_async
    def _get_presence_recipients(self, user_id: int) -> list[tuple[int, bool, bool]]:
        from django.contrib.auth import get_user_model

        User = get_user_model()
        actor = User.objects.get(id=user_id)
        privacy = get_or_create_privacy_settings(actor)
        friend_ids = get_friend_ids(user_id)
        recipients = []
        for fid in friend_ids:
            if is_blocked_between(user_id, fid):
                continue
            show_online = can_view_field(privacy.online_status_visibility, False, True)
            show_last_seen = can_view_field(privacy.last_seen_visibility, False, True)
            if show_online or show_last_seen:
                recipients.append((fid, show_online, show_last_seen))
        return recipients

    async def _notify_friends_presence(self, is_online: bool, last_seen_at):
        recipients = await self._get_presence_recipients(self.user.id)
        for fid, show_online, show_last_seen in recipients:
            await self.channel_layer.group_send(
                user_group_name(fid),
                {
                    "type": "user.broadcast",
                    "event": "presence.update",
                    "data": {
                        "user_id": self.user.id,
                        "is_online": is_online if show_online else None,
                        "last_seen_at": last_seen_at.isoformat() if show_last_seen else None,
                    },
                },
            )


class ChatConsumer(AsyncJsonWebsocketConsumer):
    """
    Conversation-scoped real-time WebSocket consumer enforcing membership,
    block checks, rate limits, and idempotent message persistence.
    """

    MAX_MESSAGES_PER_10_SECONDS = 25

    async def connect(self):
        user = self.scope.get("user")
        if not user or not user.is_authenticated:
            await self.close(code=WS_CLOSE_UNAUTHORIZED)
            return

        raw_conv_id = self.scope["url_route"]["kwargs"].get("conversation_id")
        try:
            self.conversation_id = str(uuid.UUID(str(raw_conv_id)))
        except (ValueError, TypeError):
            await self.close(code=WS_CLOSE_FORBIDDEN)
            return

        allowed = await self._authorize_connection(user.id, self.conversation_id)
        if not allowed:
            await self.close(code=WS_CLOSE_FORBIDDEN)
            return

        self.user = user
        self.room_group_name = conversation_group_name(self.conversation_id)
        self._msg_timestamps: list[float] = []
        self._last_typing_sent = 0.0

        await self.channel_layer.group_add(self.room_group_name, self.channel_name)
        await self.accept()

        await self.send_json(
            {
                "event": "connection.ready",
                "data": {
                    "conversation_id": self.conversation_id,
                    "user_id": self.user.id,
                },
            }
        )

    async def disconnect(self, close_code):
        if hasattr(self, "room_group_name"):
            await self.channel_layer.group_discard(self.room_group_name, self.channel_name)

    def _is_rate_limited(self) -> bool:
        now = time.monotonic()
        self._msg_timestamps = [t for t in self._msg_timestamps if (now - t) < 10.0]
        if len(self._msg_timestamps) >= self.MAX_MESSAGES_PER_10_SECONDS:
            return True
        self._msg_timestamps.append(now)
        return False

    async def receive_json(self, content, **kwargs):
        if not isinstance(content, dict):
            await self.send_json({"event": "error", "data": {"detail": "Invalid JSON payload."}})
            return

        action = (content.get("action") or "").strip()

        if action in ("typing.start", "typing.stop"):
            if not await self._is_typing_allowed(self.user.id):
                return
            now = time.monotonic()
            if action == "typing.start" and (now - self._last_typing_sent) < 1.5:
                return
            self._last_typing_sent = now
            await self.channel_layer.group_send(
                self.room_group_name,
                {
                    "type": "chat.broadcast",
                    "event": "typing.update",
                    "data": {
                        "conversation_id": self.conversation_id,
                        "user_id": self.user.id,
                        "username": self.user.username,
                        "is_typing": action == "typing.start",
                    },
                },
            )
            return


        if self._is_rate_limited():
            await self.send_json(
                {
                    "event": "error",
                    "data": {"detail": "Rate limit exceeded. Slow down briefly."},
                }
            )
            return

        try:
            if action == "message.send":
                serialized_msg = await self._handle_send_message(content)
                await self.channel_layer.group_send(
                    self.room_group_name,
                    {
                        "type": "chat.broadcast",
                        "event": "message.new",
                        "data": {"message": serialized_msg},
                    },
                )
            elif action == "message.edit":
                serialized_msg = await self._handle_edit_message(content)
                await self.channel_layer.group_send(
                    self.room_group_name,
                    {
                        "type": "chat.broadcast",
                        "event": "message.edited",
                        "data": {"message": serialized_msg},
                    },
                )
            elif action == "message.delete":
                serialized_msg = await self._handle_delete_message(content)
                await self.channel_layer.group_send(
                    self.room_group_name,
                    {
                        "type": "chat.broadcast",
                        "event": "message.deleted",
                        "data": {"message": serialized_msg},
                    },
                )
            elif action == "message.react":
                reaction_payload = await self._handle_react_message(content)
                await self.channel_layer.group_send(
                    self.room_group_name,
                    {
                        "type": "chat.broadcast",
                        "event": "message.reaction",
                        "data": reaction_payload,
                    },
                )
            elif action == "message.delivered":
                msg_ids = await self._handle_delivered()
                if msg_ids:
                    await self.channel_layer.group_send(
                        self.room_group_name,
                        {
                            "type": "chat.broadcast",
                            "event": "receipt.updated",
                            "data": {
                                "conversation_id": self.conversation_id,
                                "user_id": self.user.id,
                                "status": "delivered",
                                "message_ids": msg_ids,
                            },
                        },
                    )
            elif action == "message.read":
                msg_ids = await self._handle_read(content)
                if msg_ids:
                    await self.channel_layer.group_send(
                        self.room_group_name,
                        {
                            "type": "chat.broadcast",
                            "event": "receipt.updated",
                            "data": {
                                "conversation_id": self.conversation_id,
                                "user_id": self.user.id,
                                "status": "read",
                                "message_ids": msg_ids,
                            },
                        },
                    )
            else:
                await self.send_json(
                    {
                        "event": "error",
                        "data": {"detail": f"Unsupported action '{action}'."},
                    }
                )
        except APIException as exc:
            await self.send_json(
                {
                    "event": "error",
                    "data": {
                        "action": action,
                        "detail": exc.detail,
                    },
                }
            )
        except (ValueError, TypeError) as exc:
            await self.send_json(
                {
                    "event": "error",
                    "data": {
                        "action": action,
                        "detail": str(exc),
                    },
                }
            )

    async def chat_broadcast(self, event):
        await self.send_json(
            {
                "event": event["event"],
                "data": event["data"],
            }
        )

    @database_sync_to_async
    def _authorize_connection(self, user_id: int, conversation_id: str) -> bool:
        try:
            membership = get_active_membership(conversation_id, user_id)
        except APIException:
            return False

        conversation = membership.conversation
        if conversation.type == Conversation.Type.DIRECT:
            other_ids = list(
                ConversationParticipant.objects.filter(conversation=conversation)
                .exclude(user_id=user_id)
                .values_list("user_id", flat=True)
            )
            for other_id in other_ids:
                if is_blocked_between(user_id, other_id):
                    return False
        return True

    @database_sync_to_async
    def _handle_send_message(self, payload: dict) -> dict:
        reply_to_id = payload.get("reply_to_id")
        client_msg_id = payload.get("client_msg_id")
        sender_device_id = payload.get("sender_device_id")
        parsed_reply = uuid.UUID(str(reply_to_id)) if reply_to_id else None
        parsed_client = uuid.UUID(str(client_msg_id)) if client_msg_id else None
        parsed_device = uuid.UUID(str(sender_device_id)) if sender_device_id else None

        message, _ = send_text_message(
            sender=self.user,
            conversation_id=self.conversation_id,
            content=payload.get("content", ""),
            reply_to_id=parsed_reply,
            client_msg_id=parsed_client,
            is_encrypted=bool(payload.get("is_encrypted", False)),
            encryption_version=int(payload.get("encryption_version", 0) or 0),
            sender_device_id=parsed_device,
            encrypted_payload=payload.get("encrypted_payload") or {},
        )
        return MessageSerializer(message).data


    @database_sync_to_async
    def _handle_edit_message(self, payload: dict) -> dict:
        message_id = uuid.UUID(str(payload.get("message_id")))
        message = edit_message(
            user=self.user,
            message_id=message_id,
            new_content=payload.get("content", ""),
        )
        return MessageSerializer(message).data

    @database_sync_to_async
    def _handle_delete_message(self, payload: dict) -> dict:
        message_id = uuid.UUID(str(payload.get("message_id")))
        message = delete_message_for_everyone(
            user=self.user,
            message_id=message_id,
        )
        return MessageSerializer(message).data

    @database_sync_to_async
    def _handle_delivered(self) -> list[str]:
        return mark_conversation_delivered(self.user, self.conversation_id)

    @database_sync_to_async
    def _handle_read(self, payload: dict) -> list[str]:
        up_to = payload.get("up_to_message_id")
        parsed_up_to = uuid.UUID(str(up_to)) if up_to else None
        return mark_conversation_read(
            user=self.user,
            conversation_id=self.conversation_id,
            up_to_message_id=parsed_up_to,
        )

    @database_sync_to_async
    def _handle_react_message(self, payload: dict) -> dict:
        message_id = uuid.UUID(str(payload.get("message_id")))
        emoji = (payload.get("emoji") or "").strip()
        if emoji:
            message = react_to_message(user=self.user, message_id=message_id, emoji=emoji)
        else:
            message = remove_message_reaction(user=self.user, message_id=message_id)
        serialized = MessageSerializer(message).data
        return {
            "conversation_id": self.conversation_id,
            "message_id": str(message.id),
            "reactions": serialized["reactions"],
        }

    @database_sync_to_async
    def _is_typing_allowed(self, user_id: int) -> bool:
        from django.contrib.auth import get_user_model

        User = get_user_model()
        user_obj = User.objects.filter(id=user_id).first()
        if not user_obj:
            return False
        return get_or_create_privacy_settings(user_obj).typing_indicators_enabled
