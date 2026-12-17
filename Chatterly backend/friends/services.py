from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from accounts.models import UserPrivacySettings
from .models import FriendRequest, UserBlock

from notifications.models import Notification
from notifications.tasks import queue_notification

User = get_user_model()


def get_blocked_user_ids(user_id: int) -> set[int]:
    """Return IDs of all users either blocked by user_id or who blocked user_id."""
    pairs = UserBlock.objects.filter(
        Q(blocker_id=user_id) | Q(blocked_id=user_id)
    ).values_list("blocker_id", "blocked_id")

    blocked_ids = set()
    for blocker_id, blocked_id in pairs:
        blocked_ids.add(blocked_id if blocker_id == user_id else blocker_id)
    return blocked_ids


def is_blocked_between(user_a_id: int, user_b_id: int) -> bool:
    return UserBlock.objects.filter(
        Q(blocker_id=user_a_id, blocked_id=user_b_id)
        | Q(blocker_id=user_b_id, blocked_id=user_a_id)
    ).exists()


def are_friends(user_a_id: int, user_b_id: int) -> bool:
    if user_a_id == user_b_id:
        return False
    return FriendRequest.objects.filter(
        Q(sender_id=user_a_id, receiver_id=user_b_id, status=FriendRequest.Status.ACCEPTED)
        | Q(sender_id=user_b_id, receiver_id=user_a_id, status=FriendRequest.Status.ACCEPTED)
    ).exists()


def get_friend_ids(user_id: int) -> list[int]:
    pairs = FriendRequest.objects.filter(
        Q(sender_id=user_id, status=FriendRequest.Status.ACCEPTED)
        | Q(receiver_id=user_id, status=FriendRequest.Status.ACCEPTED)
    ).values_list("sender_id", "receiver_id")

    friend_ids = []
    for sender_id, receiver_id in pairs:
        friend_ids.append(receiver_id if sender_id == user_id else sender_id)
    return friend_ids


def get_relationship_status(viewer_id: int, target_id: int) -> str:
    if viewer_id == target_id:
        return "self"
    if is_blocked_between(viewer_id, target_id):
        return "blocked"
    if are_friends(viewer_id, target_id):
        return "friends"
    if FriendRequest.objects.filter(
        sender_id=viewer_id,
        receiver_id=target_id,
        status=FriendRequest.Status.PENDING,
    ).exists():
        return "outgoing_pending"
    if FriendRequest.objects.filter(
        sender_id=target_id,
        receiver_id=viewer_id,
        status=FriendRequest.Status.PENDING,
    ).exists():
        return "incoming_pending"
    return "none"


def send_friend_request(sender, receiver_id: int) -> tuple[FriendRequest, bool]:
    """
    Create a pending friend request safely under row-level locks.
    Returns (friend_request, auto_accepted).
    """
    if sender.id == receiver_id:
        raise ValidationError({"receiver_id": "You cannot send a friend request to yourself."})

    ordered_ids = sorted([sender.id, receiver_id])

    with transaction.atomic():
        locked_users = {
            u.id: u
            for u in User.objects.select_for_update().filter(id__in=ordered_ids)
        }
        receiver = locked_users.get(receiver_id)
        if not receiver or not receiver.is_active or not receiver.email_verified:
            raise ValidationError({"receiver_id": "Target user was not found."})

        if is_blocked_between(sender.id, receiver.id):
            raise PermissionDenied("You cannot send a friend request to this user.")

        privacy, _ = UserPrivacySettings.objects.get_or_create(user=receiver)
        if not privacy.allow_friend_requests:
            raise PermissionDenied("This user is not accepting friend requests right now.")

        if are_friends(sender.id, receiver.id):
            raise ValidationError({"detail": "You are already friends with this user."})

        # If receiver already sent a pending request to sender, auto-accept it cleanly.
        reverse_pending = FriendRequest.objects.select_for_update().filter(
            sender_id=receiver.id,
            receiver_id=sender.id,
            status=FriendRequest.Status.PENDING,
        ).first()

        if reverse_pending:
            reverse_pending.status = FriendRequest.Status.ACCEPTED
            reverse_pending.responded_at = timezone.now()
            reverse_pending.save(update_fields=["status", "responded_at", "updated_at"])

            queue_notification(
                recipient_id=receiver.id,
                actor_id=sender.id,
                notification_type=Notification.Type.FRIEND_REQUEST_ACCEPTED,
                title=f"{sender.username} accepted your friend request",
                body=f"You and {sender.username} are now friends.",
                data={"friend_request_id": reverse_pending.id, "user_id": sender.id},
                dedupe_key=f"friend_req_accepted:{reverse_pending.id}",
            )

            return reverse_pending, True

        existing_pending = FriendRequest.objects.filter(
            sender_id=sender.id,
            receiver_id=receiver.id,
            status=FriendRequest.Status.PENDING,
        ).first()
        if existing_pending:
            raise ValidationError({"detail": "A friend request is already pending."})

        try:
            friend_request = FriendRequest.objects.create(
                sender=sender,
                receiver=receiver,
                status=FriendRequest.Status.PENDING,
            )

        except IntegrityError as exc:
            raise ValidationError({"detail": "A friend request is already pending."}) from exc

        queue_notification(
            recipient_id=receiver.id,
            actor_id=sender.id,
            notification_type=Notification.Type.FRIEND_REQUEST_RECEIVED,
            title=f"New friend request from {sender.username}",
            body=f"{sender.first_name} {sender.last_name}".strip() or sender.username,
            data={"friend_request_id": friend_request.id, "user_id": sender.id},
            dedupe_key=f"friend_req_received:{friend_request.id}",
        )
        return friend_request, False


def accept_friend_request(user, request_id: int) -> FriendRequest:
    with transaction.atomic():
        friend_request = (
            FriendRequest.objects.select_for_update()
            .select_related("sender", "receiver")
            .filter(id=request_id)
            .first()
        )
        if not friend_request or friend_request.receiver_id != user.id:
            raise PermissionDenied("Friend request not found.")

        if friend_request.status != FriendRequest.Status.PENDING:
            raise ValidationError({"detail": f"Cannot accept a request that is {friend_request.status}."})

        if is_blocked_between(friend_request.sender_id, friend_request.receiver_id):
            raise PermissionDenied("Cannot accept friend request due to a block.")

        friend_request.status = FriendRequest.Status.ACCEPTED
        friend_request.responded_at = timezone.now()
        friend_request.save(update_fields=["status", "responded_at", "updated_at"])
        queue_notification(
            recipient_id=friend_request.sender_id,
            actor_id=user.id,
            notification_type=Notification.Type.FRIEND_REQUEST_ACCEPTED,
            title=f"{user.username} accepted your friend request",
            body=f"You and {user.username} are now friends.",
            data={"friend_request_id": friend_request.id, "user_id": user.id},
            dedupe_key=f"friend_req_accepted:{friend_request.id}",
        )

        return friend_request


def reject_friend_request(user, request_id: int) -> FriendRequest:
    with transaction.atomic():
        friend_request = (
            FriendRequest.objects.select_for_update()
            .select_related("sender", "receiver")
            .filter(id=request_id)
            .first()
        )
        if not friend_request or friend_request.receiver_id != user.id:
            raise PermissionDenied("Friend request not found.")

        if friend_request.status != FriendRequest.Status.PENDING:
            raise ValidationError({"detail": f"Cannot reject a request that is {friend_request.status}."})

        friend_request.status = FriendRequest.Status.REJECTED
        friend_request.responded_at = timezone.now()
        friend_request.save(update_fields=["status", "responded_at", "updated_at"])
        return friend_request


def cancel_friend_request(user, request_id: int) -> FriendRequest:
    with transaction.atomic():
        friend_request = (
            FriendRequest.objects.select_for_update()
            .select_related("sender", "receiver")
            .filter(id=request_id)
            .first()
        )
        if not friend_request or friend_request.sender_id != user.id:
            raise PermissionDenied("Friend request not found.")

        if friend_request.status != FriendRequest.Status.PENDING:
            raise ValidationError({"detail": f"Cannot cancel a request that is {friend_request.status}."})

        friend_request.status = FriendRequest.Status.CANCELED
        friend_request.responded_at = timezone.now()
        friend_request.save(update_fields=["status", "responded_at", "updated_at"])
        return friend_request


def unfriend_user(user, target_user_id: int) -> None:
    if user.id == target_user_id:
        raise ValidationError({"detail": "You cannot unfriend yourself."})

    with transaction.atomic():
        updated = FriendRequest.objects.filter(
            Q(sender_id=user.id, receiver_id=target_user_id, status=FriendRequest.Status.ACCEPTED)
            | Q(sender_id=target_user_id, receiver_id=user.id, status=FriendRequest.Status.ACCEPTED)
        ).update(
            status=FriendRequest.Status.CANCELED,
            responded_at=timezone.now(),
            updated_at=timezone.now(),
        )
        if not updated:
            raise ValidationError({"detail": "You are not friends with this user."})


def block_user(blocker, blocked_user_id: int) -> UserBlock:
    if blocker.id == blocked_user_id:
        raise ValidationError({"user_id": "You cannot block yourself."})

    target = User.objects.filter(id=blocked_user_id, is_active=True).first()
    if not target:
        raise ValidationError({"user_id": "Target user was not found."})

    with transaction.atomic():
        # Sever any existing friendship and cancel any pending requests in either direction.
        FriendRequest.objects.filter(
            Q(sender_id=blocker.id, receiver_id=target.id)
            | Q(sender_id=target.id, receiver_id=blocker.id),
            status__in=[FriendRequest.Status.PENDING, FriendRequest.Status.ACCEPTED],
        ).update(
            status=FriendRequest.Status.CANCELED,
            responded_at=timezone.now(),
            updated_at=timezone.now(),
        )

        block_record, _ = UserBlock.objects.get_or_create(
            blocker=blocker,
            blocked=target,
        )
        return block_record


def unblock_user(blocker, blocked_user_id: int) -> None:
    deleted, _ = UserBlock.objects.filter(
        blocker_id=blocker.id,
        blocked_id=blocked_user_id,
    ).delete()
    if not deleted:
        raise ValidationError({"detail": "This user is not blocked."})
