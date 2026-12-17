from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer


def conversation_group_name(conversation_id) -> str:
    return f"chat_{conversation_id}"


def user_group_name(user_id: int) -> str:
    return f"user_{user_id}"


def broadcast_to_conversation(conversation_id, event_type: str, payload: dict) -> None:
    channel_layer = get_channel_layer()
    if channel_layer is None:
        return
    async_to_sync(channel_layer.group_send)(
        conversation_group_name(conversation_id),
        {
            "type": "chat.broadcast",
            "event": event_type,
            "data": payload,
        },
    )


def broadcast_to_user(user_id: int, event_type: str, payload: dict) -> None:
    channel_layer = get_channel_layer()
    if channel_layer is None:
        return
    async_to_sync(channel_layer.group_send)(
        user_group_name(user_id),
        {
            "type": "user.broadcast",
            "event": event_type,
            "data": payload,
        },
    )
