import hashlib
import hmac
import re
from django.conf import settings
from django.contrib.auth import get_user_model
from django.utils.crypto import salted_hmac

from accounts.privacy import build_public_profile_payload
from friends.services import get_blocked_user_ids

User = get_user_model()

MAX_DISCOVERY_ITEMS = 100


def _get_discovery_pepper() -> bytes:
    configured = getattr(settings, "CONTACT_DISCOVERY_PEPPER", None)
    if configured:
        return configured.encode("utf-8") if isinstance(configured, str) else configured
    return salted_hmac("chatterly.contact_discovery.v1", "pepper").digest()


def compute_contact_hmac(normalized_value: str) -> str:
    pepper = _get_discovery_pepper()
    return hmac.new(pepper, normalized_value.encode("utf-8"), hashlib.sha256).hexdigest()


def normalize_discovery_phone(raw_phone: str) -> str | None:
    if not isinstance(raw_phone, str):
        return None
    cleaned = re.sub(r"[\s\-()]+", "", raw_phone.strip())
    if not cleaned:
        return None

    if re.fullmatch(r"0[789][01]\d{8}", cleaned):
        cleaned = f"+234{cleaned[1:]}"
    elif re.fullmatch(r"234[789][01]\d{8}", cleaned):
        cleaned = f"+{cleaned}"

    if not re.fullmatch(r"^\+[1-9]\d{7,14}$", cleaned):
        return None
    return cleaned


def normalize_discovery_email(raw_email: str) -> str | None:
    if not isinstance(raw_email, str):
        return None
    cleaned = raw_email.strip().lower()
    if not cleaned or "@" not in cleaned:
        return None
    return cleaned


def discover_contacts_for_user(
    viewer,
    phone_numbers: list[str],
    emails: list[str],
    request=None,
) -> list[dict]:
    """
    Match uploaded contact identifiers against discoverable Chatterly users
    using server-side keyed HMAC-SHA256 digests without storing the user's address book.
    """
    normalized_phones = {
        norm for item in phone_numbers if (norm := normalize_discovery_phone(item))
    }
    normalized_emails = {
        norm for item in emails if (norm := normalize_discovery_email(item))
    }

    if not normalized_phones and not normalized_emails:
        return []

    target_phone_digests = {
        compute_contact_hmac(phone): phone for phone in normalized_phones
    }
    target_email_digests = {
        compute_contact_hmac(email): email for email in normalized_emails
    }

    blocked_ids = get_blocked_user_ids(viewer.id)
    matched_users_by_id = {}

    if target_phone_digests:
        phone_candidates = (
            User.objects.select_related("privacy_settings")
            .filter(
                is_active=True,
                email_verified=True,
                phone_verified=True,
                phone_number__isnull=False,
                privacy_settings__allow_phone_discovery=True,
            )
            .exclude(id=viewer.id)
            .exclude(id__in=blocked_ids)
        )
        for candidate in phone_candidates.iterator(chunk_size=500):
            digest = compute_contact_hmac(candidate.phone_number)
            if digest in target_phone_digests:
                matched_users_by_id[candidate.id] = (candidate, "phone")

    if target_email_digests:
        email_candidates = (
            User.objects.select_related("privacy_settings")
            .filter(
                is_active=True,
                email_verified=True,
                privacy_settings__allow_email_discovery=True,
            )
            .exclude(id=viewer.id)
            .exclude(id__in=blocked_ids)
        )
        for candidate in email_candidates.iterator(chunk_size=500):
            digest = compute_contact_hmac(candidate.email.strip().lower())
            if digest in target_email_digests and candidate.id not in matched_users_by_id:
                matched_users_by_id[candidate.id] = (candidate, "email")

    results = []
    for candidate, matched_via in matched_users_by_id.values():
        profile = build_public_profile_payload(candidate, viewer, request=request)
        profile["matched_via"] = matched_via
        results.append(profile)

    results.sort(
        key=lambda item: (
            item["first_name"].lower(),
            item["last_name"].lower(),
            item["username"].lower(),
        )
    )
    return results
