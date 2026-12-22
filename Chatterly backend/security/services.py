import base64
import hashlib
import os
import secrets
from datetime import timedelta
from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import check_password, make_password
from django.db import transaction
from django.db.models import F, Q
from django.utils import timezone
from cryptography.hazmat.primitives.twofactor.totp import TOTP
from cryptography.hazmat.primitives.hashes import SHA1
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken

from conversations.models import Conversation, ConversationParticipant
from friends.services import are_friends, is_blocked_between
from messaging.realtime import broadcast_to_conversation
from notifications.models import Notification
from notifications.tasks import queue_notification
from .models import (
    AbuseReport,
    CryptoDevice,
    OneTimePreKey,
    SecurityEvent,
    SignedPreKey,
    TwoFactorConfig,
    TwoFactorRecoveryCode,
    UserSession,
)

User = get_user_model()

TOTP_PERIOD_SECONDS = 30
TOTP_DIGITS = 6
RECOVERY_CODE_COUNT = 8


def extract_client_meta(request) -> dict:
    if not request:
        return {"ip_address": None, "user_agent": "", "device_name": "Web Browser", "platform": "", "browser": ""}
    xff = request.META.get("HTTP_X_FORWARDED_FOR", "")
    ip = xff.split(",")[0].strip() if xff else request.META.get("REMOTE_ADDR")
    ua = (request.META.get("HTTP_USER_AGENT") or "")[:300]

    platform = "Windows" if "Windows" in ua else "macOS" if "Mac OS" in ua else "Android" if "Android" in ua else "iOS" if ("iPhone" in ua or "iPad" in ua) else "Linux" if "Linux" in ua else "Web"
    browser = "Edge" if "Edg/" in ua else "Chrome" if "Chrome/" in ua else "Firefox" if "Firefox/" in ua else "Safari" if "Safari/" in ua else "Browser"
    custom_name = (request.data.get("device_name") if hasattr(request, "data") and isinstance(request.data, dict) else "") or ""
    device_name = str(custom_name).strip()[:120] or f"{browser} on {platform}"
    return {
        "ip_address": ip,
        "user_agent": ua,
        "device_name": device_name,
        "platform": platform,
        "browser": browser,
    }


def record_security_event(
    user,
    event_type: str,
    device_name: str = "",
    ip_address: str | None = None,
    metadata: dict | None = None,
    notify: bool = True,
    notify_title: str = "",
    notify_body: str = "",
) -> SecurityEvent:
    event = SecurityEvent.objects.create(
        user=user,
        event_type=event_type,
        device_name=device_name[:120],
        ip_address=ip_address,
        metadata=metadata or {},
    )
    if notify and notify_title:
        queue_notification(
            recipient_id=user.id,
            actor_id=None,
            notification_type=Notification.Type.SECURITY_ALERT,
            title=notify_title[:160],
            body=notify_body,
            data={"security_event_id": str(event.id), "event_type": event_type},
            dedupe_key=f"sec_evt:{event.id}",
        )
    return event


# ---------- Cryptographic Device & Prekey Management ----------

def compute_key_fingerprint(identity_public_key) -> str:
    canonical = str(identity_public_key).encode("utf-8")
    digest = hashlib.sha256(canonical).hexdigest().upper()
    return " ".join(digest[i:i + 4] for i in range(0, 32, 4))


def register_crypto_device(
    user,
    device_name: str,
    platform: str,
    browser: str,
    identity_public_key,
    signing_public_key,
    signed_prekey: dict,
    one_time_prekeys: list[dict],
    session_id=None,
    ip_address: str | None = None,
) -> CryptoDevice:
    if not identity_public_key or not signing_public_key:
        raise ValidationError({"detail": "Identity and signing public keys are required."})
    if not isinstance(signed_prekey, dict) or "key_id" not in signed_prekey or "public_key" not in signed_prekey:
        raise ValidationError({"signed_prekey": "Valid signed_prekey with key_id, public_key, and signature is required."})

    fingerprint = compute_key_fingerprint(identity_public_key)

    with transaction.atomic():
        device = CryptoDevice.objects.create(
            user=user,
            device_name=(device_name or "Web Browser")[:120],
            platform=(platform or "")[:64],
            browser=(browser or "")[:64],
            identity_public_key=identity_public_key,
            signing_public_key=signing_public_key,
            fingerprint=fingerprint,
            is_verified=True,
            is_active=True,
        )
        SignedPreKey.objects.create(
            device=device,
            key_id=int(signed_prekey["key_id"]),
            public_key=signed_prekey["public_key"],
            signature=str(signed_prekey.get("signature") or ""),
            is_active=True,
        )
        if one_time_prekeys:
            OneTimePreKey.objects.bulk_create(
                [
                    OneTimePreKey(
                        device=device,
                        key_id=int(item["key_id"]),
                        public_key=item["public_key"],
                    )
                    for item in one_time_prekeys[:100]
                ]
            )
        if session_id:
            UserSession.objects.filter(id=session_id, user=user, revoked_at__isnull=True).update(
                crypto_device=device
            )

    record_security_event(
        user=user,
        event_type=SecurityEvent.EventType.DEVICE_REGISTERED,
        device_name=device.device_name,
        ip_address=ip_address,
        metadata={"device_id": str(device.id), "fingerprint": fingerprint},
        notify=True,
        notify_title="New encryption device registered",
        notify_body=f"{device.device_name} registered end-to-end encryption keys.",
    )
    return device


def replenish_device_prekeys(user, device_id, signed_prekey: dict | None = None, one_time_prekeys: list[dict] | None = None) -> dict:
    device = CryptoDevice.objects.filter(id=device_id, user=user, is_active=True).first()
    if not device:
        raise NotFound("Active cryptographic device not found.")

    with transaction.atomic():
        if signed_prekey:
            SignedPreKey.objects.filter(device=device, is_active=True).update(is_active=False)
            SignedPreKey.objects.update_or_create(
                device=device,
                key_id=int(signed_prekey["key_id"]),
                defaults={
                    "public_key": signed_prekey["public_key"],
                    "signature": str(signed_prekey.get("signature") or ""),
                    "is_active": True,
                },
            )
        added = 0
        if one_time_prekeys:
            existing_ids = set(
                OneTimePreKey.objects.filter(device=device).values_list("key_id", flat=True)
            )
            new_rows = [
                OneTimePreKey(
                    device=device,
                    key_id=int(item["key_id"]),
                    public_key=item["public_key"],
                )
                for item in one_time_prekeys[:100]
                if int(item["key_id"]) not in existing_ids
            ]
            if new_rows:
                OneTimePreKey.objects.bulk_create(new_rows)
                added = len(new_rows)

    available_otpk = OneTimePreKey.objects.filter(device=device, consumed_at__isnull=True).count()
    return {"added_one_time_prekeys": added, "available_one_time_prekeys": available_otpk}


def get_user_key_bundles(viewer, target_user_id: int) -> list[dict]:
    if viewer.id != target_user_id:
        if is_blocked_between(viewer.id, target_user_id):
            raise PermissionDenied("Cannot fetch encryption keys for this user.")
        shares_chat = ConversationParticipant.objects.filter(
            user_id=viewer.id,
            is_active=True,
            conversation__participants__user_id=target_user_id,
            conversation__participants__is_active=True,
        ).exists()
        if not shares_chat and not are_friends(viewer.id, target_user_id):
            raise PermissionDenied("You are not authorized to fetch encryption keys for this user.")

    devices = list(
        CryptoDevice.objects.filter(user_id=target_user_id, is_active=True)
        .order_by("-created_at")
    )
    now = timezone.now()
    bundles = []
    for dev in devices:
        spk = (
            SignedPreKey.objects.filter(device=dev, is_active=True)
            .order_by("-created_at")
            .first()
        )
        otpk_payload = None
        with transaction.atomic():
            otpk = (
                OneTimePreKey.objects.select_for_update(skip_locked=True)
                .filter(device=dev, consumed_at__isnull=True)
                .order_by("key_id")
                .first()
            )
            if otpk:
                otpk.consumed_at = now
                otpk.save(update_fields=["consumed_at"])
                otpk_payload = {
                    "key_id": otpk.key_id,
                    "public_key": otpk.public_key,
                }

        bundles.append(
            {
                "device_id": str(dev.id),
                "user_id": dev.user_id,
                "device_name": dev.device_name,
                "fingerprint": dev.fingerprint,
                "identity_public_key": dev.identity_public_key,
                "signing_public_key": dev.signing_public_key,
                "signed_prekey": (
                    {
                        "key_id": spk.key_id,
                        "public_key": spk.public_key,
                        "signature": spk.signature,
                    }
                    if spk
                    else None
                ),
                "one_time_prekey": otpk_payload,
            }
        )
    return bundles

def trigger_group_epoch_rotation_for_user(user_id: int, reason: str) -> None:
    group_ids = list(
        ConversationParticipant.objects.filter(
            user_id=user_id,
            is_active=True,
            conversation__type=Conversation.Type.GROUP,
        ).values_list("conversation_id", flat=True)
    )
    if not group_ids:
        return
    Conversation.objects.filter(id__in=group_ids).update(
        encryption_epoch=F("encryption_epoch") + 1
    )
    for conv in Conversation.objects.filter(id__in=group_ids):
        broadcast_to_conversation(
            conv.id,
            "conversation.key_rotation_required",
            {
                "conversation_id": str(conv.id),
                "encryption_epoch": conv.encryption_epoch,
                "reason": reason,
            },
        )


def revoke_crypto_device(user, device_id, ip_address: str | None = None) -> CryptoDevice:
    now = timezone.now()
    device = CryptoDevice.objects.filter(id=device_id, user=user).first()
    if not device:
        raise NotFound("Device not found.")

    if device.is_active:
        device.is_active = False
        device.revoked_at = now
        device.save(update_fields=["is_active", "revoked_at"])
        OneTimePreKey.objects.filter(device=device, consumed_at__isnull=True).update(consumed_at=now)

        linked_sessions = list(
            UserSession.objects.filter(crypto_device=device, revoked_at__isnull=True)
        )
        for sess in linked_sessions:
            _blacklist_jti(sess.refresh_jti)
        UserSession.objects.filter(crypto_device=device, revoked_at__isnull=True).update(revoked_at=now)

        trigger_group_epoch_rotation_for_user(user.id, reason="device_revoked")
        record_security_event(
            user=user,
            event_type=SecurityEvent.EventType.DEVICE_REVOKED,
            device_name=device.device_name,
            ip_address=ip_address,
            metadata={"device_id": str(device.id)},
            notify=True,
            notify_title="Encryption device revoked",
            notify_body=f"{device.device_name} was removed from your account.",
        )

    return device


# ---------- Session Management ----------

def _blacklist_jti(jti: str) -> None:
    if not jti:
        return
    token_obj = OutstandingToken.objects.filter(jti=jti).first()
    if token_obj:
        BlacklistedToken.objects.get_or_create(token=token_obj)


def record_user_session(user, refresh_jti: str, request=None) -> UserSession:
    meta = extract_client_meta(request)
    session = UserSession.objects.create(
        user=user,
        refresh_jti=refresh_jti,
        device_name=meta["device_name"],
        platform=meta["platform"],
        browser=meta["browser"],
        ip_address=meta["ip_address"],
        user_agent=meta["user_agent"],
    )
    return session


def revoke_user_session(user, session_id, ip_address: str | None = None) -> UserSession:
    session = UserSession.objects.filter(id=session_id, user=user).first()
    if not session:
        raise NotFound("Session not found.")

    if session.revoked_at is None:
        now = timezone.now()
        session.revoked_at = now
        session.save(update_fields=["revoked_at"])
        _blacklist_jti(session.refresh_jti)
        if session.crypto_device_id:
            revoke_crypto_device(user, session.crypto_device_id, ip_address=ip_address)
    return session


def revoke_other_sessions(user, keep_session_id=None, ip_address: str | None = None) -> int:
    now = timezone.now()
    qs = UserSession.objects.filter(user=user, revoked_at__isnull=True)
    if keep_session_id:
        qs = qs.exclude(id=keep_session_id)

    sessions = list(qs)
    for sess in sessions:
        _blacklist_jti(sess.refresh_jti)
        if sess.crypto_device_id:
            revoke_crypto_device(user, sess.crypto_device_id, ip_address=ip_address)

    count = qs.update(revoked_at=now)
    if count > 0:
        record_security_event(
            user=user,
            event_type=SecurityEvent.EventType.SESSIONS_REVOKED,
            ip_address=ip_address,
            metadata={"revoked_count": count},
            notify=True,
            notify_title="Signed out of other sessions",
            notify_body=f"{count} other active session(s) were signed out.",
        )
    return count


# ---------- Two-Step Verification (TOTP + Hashed Recovery Codes) ----------

def _build_totp(secret_b32: str) -> TOTP:
    raw_key = base64.b32decode(secret_b32.upper(), casefold=True)
    return TOTP(key=raw_key, length=TOTP_DIGITS, algorithm=SHA1(), time_step=TOTP_PERIOD_SECONDS)



def _generate_recovery_codes(user) -> list[str]:
    TwoFactorRecoveryCode.objects.filter(user=user).delete()
    raw_codes = []
    rows = []
    for _ in range(RECOVERY_CODE_COUNT):
        part_a = secrets.token_hex(2).upper()
        part_b = secrets.token_hex(2).upper()
        code = f"{part_a}-{part_b}"
        raw_codes.append(code)
        rows.append(
            TwoFactorRecoveryCode(
                user=user,
                code_hash=make_password(code),
            )
        )
    TwoFactorRecoveryCode.objects.bulk_create(rows)
    return raw_codes


def setup_totp_2fa(user) -> dict:
    secret_bytes = os.urandom(20)
    secret_b32 = base64.b32encode(secret_bytes).decode("ascii").rstrip("=")
    config, _ = TwoFactorConfig.objects.update_or_create(
        user=user,
        defaults={
            "totp_secret": secret_b32,
            "is_enabled": False,
            "last_used_timestep": None,
        },
    )
    issuer = "Chatterly"
    otpauth_uri = (
        f"otpauth://totp/{issuer}:{user.username}"
        f"?secret={secret_b32}&issuer={issuer}&algorithm=SHA1&digits=6&period=30"
    )
    return {
        "secret": secret_b32,
        "otpauth_uri": otpauth_uri,
        "is_enabled": config.is_enabled,
    }


def _verify_totp_token(config: TwoFactorConfig, code: str) -> bool:
    clean_code = str(code or "").strip().replace(" ", "")
    if not clean_code.isdigit() or len(clean_code) != TOTP_DIGITS:
        return False

    now_ts = int(timezone.now().timestamp())
    current_step = now_ts // TOTP_PERIOD_SECONDS
    totp = _build_totp(config.totp_secret)

    for offset in (-1, 0, 1):
        step = current_step + offset
        if config.last_used_timestep is not None and step <= config.last_used_timestep:
            continue
        ts_to_check = step * TOTP_PERIOD_SECONDS
        expected = totp.generate(ts_to_check).decode("ascii")
        if secrets.compare_digest(expected, clean_code):
            config.last_used_timestep = step
            config.save(update_fields=["last_used_timestep", "updated_at"])
            return True
    return False


def confirm_enable_totp_2fa(user, code: str, ip_address: str | None = None) -> list[str]:
    config = TwoFactorConfig.objects.filter(user=user).first()
    if not config:
        raise ValidationError({"detail": "Initiate two-step verification setup first."})
    if not _verify_totp_token(config, code):
        raise ValidationError({"code": "Invalid or expired 6-digit authenticator code."})

    config.is_enabled = True
    config.enabled_at = timezone.now()
    config.save(update_fields=["is_enabled", "enabled_at", "updated_at"])

    recovery_codes = _generate_recovery_codes(user)
    record_security_event(
        user=user,
        event_type=SecurityEvent.EventType.TWO_FA_ENABLED,
        ip_address=ip_address,
        notify=True,
        notify_title="Two-step verification enabled",
        notify_body="Authenticator app protection is now active on your account.",
    )
    return recovery_codes


def disable_totp_2fa(user, password: str, ip_address: str | None = None) -> None:
    if not user.check_password(password):
        raise ValidationError({"password": "Incorrect password."})

    TwoFactorConfig.objects.filter(user=user).delete()
    TwoFactorRecoveryCode.objects.filter(user=user).delete()
    record_security_event(
        user=user,
        event_type=SecurityEvent.EventType.TWO_FA_DISABLED,
        ip_address=ip_address,
        notify=True,
        notify_title="Two-step verification disabled",
        notify_body="Two-step verification was turned off for your account.",
    )


def regenerate_2fa_recovery_codes(user, password: str) -> list[str]:
    if not user.check_password(password):
        raise ValidationError({"password": "Incorrect password."})
    config = TwoFactorConfig.objects.filter(user=user, is_enabled=True).first()
    if not config:
        raise ValidationError({"detail": "Two-step verification is not enabled."})
    return _generate_recovery_codes(user)


def verify_user_2fa_challenge(user, totp_code: str = "", recovery_code: str = "") -> bool:
    config = TwoFactorConfig.objects.filter(user=user, is_enabled=True).first()
    if not config:
        return True

    if totp_code and _verify_totp_token(config, totp_code):
        return True

    clean_recovery = str(recovery_code or "").strip().upper()
    if clean_recovery:
        now = timezone.now()
        unused = list(
            TwoFactorRecoveryCode.objects.filter(user=user, used_at__isnull=True)
        )
        for rc in unused:
            if check_password(clean_recovery, rc.code_hash):
                rc.used_at = now
                rc.save(update_fields=["used_at"])
                return True

    return False


# ---------- Abuse Reporting & Moderation ----------

def submit_abuse_report(
    reporter,
    category: str,
    description: str = "",
    reported_user_id: int | None = None,
    reported_message_id=None,
) -> AbuseReport:
    if not reported_user_id and not reported_message_id:
        raise ValidationError({"detail": "Specify a user or message to report."})

    target_user = None
    if reported_user_id:
        if int(reported_user_id) == reporter.id:
            raise ValidationError({"reported_user_id": "You cannot report yourself."})

        target_user = User.objects.filter(id=reported_user_id, is_active=True).first()
        if not target_user:
            raise NotFound("Reported user not found.")

    target_message = None
    if reported_message_id:
        from messaging.services import get_authorized_message

        target_message, _ = get_authorized_message(reporter, reported_message_id)
        if not target_user and target_message.sender_id:
            if target_message.sender_id == reporter.id:
                raise ValidationError({"reported_message_id": "You cannot report your own message."})
            target_user = target_message.sender

    cutoff = timezone.now() - timedelta(hours=24)
    duplicate_qs = AbuseReport.objects.filter(
        reporter=reporter,
        created_at__gte=cutoff,
    )
    if target_message:
        duplicate_qs = duplicate_qs.filter(reported_message=target_message)
    elif target_user:
        duplicate_qs = duplicate_qs.filter(reported_user=target_user, reported_message__isnull=True)

    if duplicate_qs.exists():
        raise ValidationError({"detail": "You have already submitted a report for this item recently."})

    return AbuseReport.objects.create(
        reporter=reporter,
        reported_user=target_user,
        reported_message=target_message,
        category=category,
        description=(description or "").strip()[:1000],
    )

