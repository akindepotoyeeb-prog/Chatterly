import uuid
from urllib.parse import parse_qs

from channels.db import database_sync_to_async
from channels.middleware import BaseMiddleware
from django.contrib.auth import get_user_model
from django.contrib.auth.models import AnonymousUser
from django.core.cache import cache

User = get_user_model()

WS_TICKET_TTL_SECONDS = 30
WS_TICKET_PREFIX = "chatterly:ws_ticket:"


def issue_ws_ticket(user_id: int) -> dict:
    ticket = str(uuid.uuid4())
    cache.set(f"{WS_TICKET_PREFIX}{ticket}", int(user_id), timeout=WS_TICKET_TTL_SECONDS)
    return {
        "ticket": ticket,
        "expires_in": WS_TICKET_TTL_SECONDS,
    }


def consume_ws_ticket(ticket: str):
    if not ticket:
        return None
    cache_key = f"{WS_TICKET_PREFIX}{ticket}"
    user_id = cache.get(cache_key)
    if user_id is None:
        return None
    # Single-use: delete immediately upon handshake consumption
    cache.delete(cache_key)
    return User.objects.filter(
        id=user_id,
        is_active=True,
        email_verified=True,
    ).first()


@database_sync_to_async
def _authenticate_ticket_async(ticket: str):
    return consume_ws_ticket(ticket)


class WebSocketTicketAuthMiddleware(BaseMiddleware):
    """
    Authenticates WebSocket connections using a short-lived (30s), single-use
    connection ticket issued via POST /api/auth/ws-ticket/.
    Never accepts long-lived JWT access or refresh tokens in query strings.
    """

    async def __call__(self, scope, receive, send):
        query_string = scope.get("query_string", b"").decode("utf-8", errors="ignore")
        params = parse_qs(query_string)
        ticket = (params.get("ticket") or [""])[0].strip()

        user = await _authenticate_ticket_async(ticket)
        scope["user"] = user if user is not None else AnonymousUser()
        return await super().__call__(scope, receive, send)
