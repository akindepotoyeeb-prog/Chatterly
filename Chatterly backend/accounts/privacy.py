from datetime import timedelta
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from accounts.models import UserPrivacySettings
from friends.services import are_friends, get_relationship_status, is_blocked_between

ONLINE_WINDOW_SECONDS = 120


def get_or_create_privacy_settings(user) -> UserPrivacySettings:
    privacy, _ = UserPrivacySettings.objects.get_or_create(user=user)
    return privacy


def can_view_field(visibility: str, is_self: bool, is_friend: bool) -> bool:
    if is_self:
        return True
    if visibility == UserPrivacySettings.Visibility.EVERYONE:
        return True
    if visibility == UserPrivacySettings.Visibility.FRIENDS:
        return is_friend
    return False


def is_user_effectively_online(user) -> bool:
    if not user.last_seen_at:
        return False
    return (timezone.now() - user.last_seen_at) <= timedelta(seconds=ONLINE_WINDOW_SECONDS)


def build_public_profile_payload(target_user, viewer, request=None) -> dict:
    """
    Build a profile dictionary for target_user strictly filtered by
    target_user's UserPrivacySettings relative to viewer.
    """
    if viewer.id != target_user.id and is_blocked_between(viewer.id, target_user.id):
        raise PermissionDenied("You cannot view this user's profile.")

    is_self = viewer.id == target_user.id
    is_friend = False if is_self else are_friends(viewer.id, target_user.id)
    privacy = get_or_create_privacy_settings(target_user)

    show_email = can_view_field(privacy.email_visibility, is_self, is_friend)
    show_phone = can_view_field(privacy.phone_visibility, is_self, is_friend)
    show_photo = can_view_field(privacy.profile_photo_visibility, is_self, is_friend)
    show_about = can_view_field(privacy.about_visibility, is_self, is_friend)
    show_online = can_view_field(privacy.online_status_visibility, is_self, is_friend)
    show_last_seen = can_view_field(privacy.last_seen_visibility, is_self, is_friend)

    photo_url = None
    if show_photo and target_user.profile_picture:
        raw_url = target_user.profile_picture.url
        photo_url = request.build_absolute_uri(raw_url) if request else raw_url

    return {
        "id": target_user.id,
        "username": target_user.username,
        "first_name": target_user.first_name,
        "last_name": target_user.last_name,
        "email": target_user.email if show_email else None,
        "phone_number": target_user.phone_number if show_phone else None,
        "profile_picture": photo_url,
        "about": target_user.about if show_about else "",
        "bio": target_user.bio if show_about else "",
        "is_online": is_user_effectively_online(target_user) if show_online else None,
        "last_seen_at": (
            target_user.last_seen_at.isoformat()
            if (show_last_seen and target_user.last_seen_at)
            else None
        ),
        "relationship_status": get_relationship_status(viewer.id, target_user.id),
    }
