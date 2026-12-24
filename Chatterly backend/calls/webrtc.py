import base64
import hashlib
import hmac
import os
import time
import jwt
from django.conf import settings

DEFAULT_STUN_URLS = [
    "stun:https://google.com",
    "stun:https://google.com",
]


TURN_CREDENTIAL_TTL_SECONDS = 3600  # 1 hour
LIVEKIT_TOKEN_TTL_SECONDS = 7200    # 2 hours


def _get_setting_or_env(name: str, default: str = "") -> str:
    val = getattr(settings, name, None)
    if val is not None and str(val).strip() != "":
        return str(val).strip()
    return os.getenv(name, default).strip()

def _parse_csv_env(name: str, default: list[str] | None = None) -> list[str]:
    raw = _get_setting_or_env(name, "")
    if not raw:
        return list(default or [])
    return [item.strip() for item in raw.split(",") if item.strip()]

def build_ice_servers_payload(user_id: int) -> dict:
    """
    Build WebRTC iceServers config with public STUN and either:
    - Short-lived HMAC-SHA1 coturn REST API credentials (TURN_SECRET), or
    - Static free-tier TURN credentials (TURN_USERNAME + TURN_CREDENTIAL).
    """
    stun_urls = _parse_csv_env("STUN_URLS", DEFAULT_STUN_URLS)
    ice_servers = []
    if stun_urls:
        ice_servers.append({"urls": stun_urls})

    turn_urls = _parse_csv_env("TURN_URLS", [])
    turn_secret = _get_setting_or_env("TURN_SECRET", "")
    turn_username = _get_setting_or_env("TURN_USERNAME", "")
    turn_credential = _get_setting_or_env("TURN_CREDENTIAL", "")

    if turn_urls and turn_secret:
        expiry = int(time.time()) + TURN_CREDENTIAL_TTL_SECONDS
        username = f"{expiry}:{int(user_id)}"
        digest = hmac.new(
            turn_secret.encode("utf-8"),
            username.encode("utf-8"),
            hashlib.sha1,
        ).digest()
        credential = base64.b64encode(digest).decode("utf-8")
        ice_servers.append(
            {
                "urls": turn_urls,
                "username": username,
                "credential": credential,
            }
        )
    elif turn_urls and turn_username and turn_credential:
        ice_servers.append(
            {
                "urls": turn_urls,
                "username": turn_username,
                "credential": turn_credential,
            }
        )

    return {
        "iceServers": ice_servers,
        "iceTransportPolicy": _get_setting_or_env("WEBRTC_ICE_TRANSPORT_POLICY", "all"),
        "ttl": TURN_CREDENTIAL_TTL_SECONDS,
    }


def get_sfu_config() -> dict:
    livekit_url = _get_setting_or_env("LIVEKIT_URL", "")
    api_key = _get_setting_or_env("LIVEKIT_API_KEY", "")
    api_secret = _get_setting_or_env("LIVEKIT_API_SECRET", "")
    configured = bool(livekit_url and api_key and api_secret)
    return {
        "provider": "livekit" if configured else "mesh_fallback",
        "configured": configured,
        "url": livekit_url or None,
        "max_group_participants": int(getattr(settings, "CALL_MAX_GROUP_PARTICIPANTS", 12)),
    }

def issue_livekit_participant_token(call_session, user) -> dict | None:
    livekit_url = _get_setting_or_env("LIVEKIT_URL", "")
    api_key = _get_setting_or_env("LIVEKIT_API_KEY", "")
    api_secret = _get_setting_or_env("LIVEKIT_API_SECRET", "")
    if not (livekit_url and api_key and api_secret and call_session.sfu_room_name):
        return None

    now = int(time.time())
    display_name = f"{user.first_name} {user.last_name}".strip() or user.username
    claims = {
        "iss": api_key,
        "sub": str(user.id),
        "name": display_name,
        "nbf": now - 5,
        "exp": now + LIVEKIT_TOKEN_TTL_SECONDS,
        "video": {
            "roomJoin": True,
            "room": call_session.sfu_room_name,
            "canPublish": True,
            "canSubscribe": True,
            "canPublishData": True,
        },
        "metadata": f'{{"user_id":{int(user.id)},"username":"{user.username}"}}',
    }
    token = jwt.encode(claims, api_secret, algorithm="HS256")
    return {
        "provider": "livekit",
        "url": livekit_url,
        "room_name": call_session.sfu_room_name,
        "token": token,
        "expires_in": LIVEKIT_TOKEN_TTL_SECONDS,
    }

