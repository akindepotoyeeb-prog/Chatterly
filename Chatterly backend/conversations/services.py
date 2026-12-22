from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError

from friends.services import are_friends, is_blocked_between
from .models import Conversation, ConversationParticipant

from django.db.models import Case, F, IntegerField, When

from notifications.models import Notification
from notifications.tasks import queue_notification

from accounts.privacy import can_view_field, get_or_create_privacy_settings

from messaging.realtime import broadcast_to_conversation


User = get_user_model()


def get_active_membership(conversation_id, user_id: int) -> ConversationParticipant:
    membership = (
        ConversationParticipant.objects.select_related("conversation", "user")
        .filter(
            conversation_id=conversation_id,
            user_id=user_id,
            is_active=True,
        )
        .first()
    )
    if not membership:
        raise NotFound("Conversation not found.")
    return membership


def _require_group_admin(membership: ConversationParticipant) -> None:
    if membership.conversation.type != Conversation.Type.GROUP:
        raise ValidationError({"detail": "This action is only valid for group conversations."})
    if membership.role not in (
        ConversationParticipant.Role.OWNER,
        ConversationParticipant.Role.ADMIN,
    ):
        raise PermissionDenied("Only group owners or admins can perform this action.")


def get_or_create_direct_conversation(user, target_user_id: int) -> tuple[Conversation, bool]:
    if user.id == target_user_id:
        raise ValidationError({"user_id": "You cannot start a direct conversation with yourself."})

    target = User.objects.filter(
        id=target_user_id,
        is_active=True,
        email_verified=True,
    ).first()
    if not target:
        raise ValidationError({"user_id": "Target user was not found."})

    if is_blocked_between(user.id, target.id):
        raise PermissionDenied("You cannot message this user.")

    is_friend = are_friends(user.id, target.id)
    target_privacy = get_or_create_privacy_settings (target)
    if not can_view_field(target_privacy.who_can_message, False, is_friend):
        raise PermissionDenied("This user is not accepting direct messages.")
    if not is_friend and target_privacy.who_can_message != "everyone":
        raise PermissionDenied("You must be accepted friends before starting a direct chat.")


    direct_key = Conversation.build_direct_key(user.id, target.id)
    existing = Conversation.objects.filter(
        type=Conversation.Type.DIRECT,
        direct_key=direct_key,
    ).first()

    if existing:
        # Ensure both participants have active membership records
        ConversationParticipant.objects.filter(
            conversation=existing,
            user_id__in=[user.id, target.id],
        ).update(is_active=True, left_at=None)
        return existing, False

    if not are_friends(user.id, target.id):
        raise PermissionDenied("You must be accepted friends before starting a direct chat.")

    try:
        with transaction.atomic():
            conversation = Conversation.objects.create(
                type=Conversation.Type.DIRECT,
                direct_key=direct_key,
                created_by=user,
            )
            ConversationParticipant.objects.bulk_create(
                [
                    ConversationParticipant(
                        conversation=conversation,
                        user=user,
                        role=ConversationParticipant.Role.MEMBER,
                    ),
                    ConversationParticipant(
                        conversation=conversation,
                        user=target,
                        role=ConversationParticipant.Role.MEMBER,
                    ),
                ]
            )
            return conversation, True
    except IntegrityError:
        existing = Conversation.objects.get(
            type=Conversation.Type.DIRECT,
            direct_key=direct_key,
        )
        return existing, False


def create_group_conversation(
    creator,
    title: str,
    description: str = "",
    avatar=None,
    member_ids: list[int] | None = None,
) -> Conversation:
    clean_title = (title or "").strip()
    if not clean_title:
        raise ValidationError({"title": "Group title is required."})

    unique_member_ids = {int(uid) for uid in (member_ids or []) if int(uid) != creator.id}
    if not unique_member_ids:
        raise ValidationError({"member_ids": "Select at least one friend to create a group."})

    valid_users = list(
        User.objects.filter(
            id__in=unique_member_ids,
            is_active=True,
            email_verified=True,
        )
    )
    if len(valid_users) != len(unique_member_ids):
        raise ValidationError({"member_ids": "One or more selected users were not found."})

    for member in valid_users:
        member_privacy = get_or_create_privacy_settings(member)
        if not can_view_field(member_privacy.who_can_add_to_groups, False, are_friends(creator.id, member.id)):
            raise PermissionDenied(f"@{member.username} does not allow being added to groups.")

        if is_blocked_between(creator.id, member.id) or not are_friends(creator.id, member.id):
            raise PermissionDenied(
                f"You can only add accepted friends to a new group (invalid user: {member.username})."
            )

    with transaction.atomic():
        conversation = Conversation.objects.create(
            type=Conversation.Type.GROUP,
            title=clean_title,
            description=(description or "").strip(),
            avatar=avatar,
            created_by=creator,
        )
        participants = [
            ConversationParticipant(
                conversation=conversation,
                user=creator,
                role=ConversationParticipant.Role.OWNER,
            )
        ] + [
            ConversationParticipant(
                conversation=conversation,
                user=member,
                role=ConversationParticipant.Role.MEMBER,
            )
            for member in valid_users
        ]
        ConversationParticipant.objects.bulk_create(participants)
        return conversation


def update_group_conversation(user, conversation_id, validated_data: dict) -> Conversation:
    membership = get_active_membership(conversation_id, user.id)
    _require_group_admin(membership)

    conversation = membership.conversation
    updated_fields = ["updated_at"]

    if "title" in validated_data:
        clean_title = (validated_data["title"] or "").strip()
        if not clean_title:
            raise ValidationError({"title": "Group title cannot be empty."})
        conversation.title = clean_title
        updated_fields.append("title")

    if "description" in validated_data:
        conversation.description = (validated_data["description"] or "").strip()
        updated_fields.append("description")

    if "avatar" in validated_data:
        conversation.avatar = validated_data["avatar"]
        updated_fields.append("avatar")

    conversation.save(update_fields=updated_fields)
    return conversation


def add_group_members(actor, conversation_id, user_ids: list[int]) -> list[User]:
    membership = get_active_membership(conversation_id, actor.id)
    _require_group_admin(membership)

    candidate_ids = {int(uid) for uid in user_ids if int(uid) != actor.id}
    if not candidate_ids:
        raise ValidationError({"user_ids": "Provide at least one valid user ID to add."})

    users = list(
        User.objects.filter(
            id__in=candidate_ids,
            is_active=True,
            email_verified=True,
        )
    )
    if len(users) != len(candidate_ids):
        raise ValidationError({"user_ids": "One or more users were not found."})

    for target in users:
        member_privacy = get_or_create_privacy_settings(target)
        if not can_view_field(member_privacy.who_can_add_to_groups, False, are_friends(actor.id, target.id)):
            raise PermissionDenied(f"@{target.username} does not allow being added to groups.")

        if is_blocked_between(actor.id, target.id) or not are_friends(actor.id, target.id):
            raise PermissionDenied(f"You can only add accepted friends ({target.username}).")

    added_users = []
    with transaction.atomic():
        for target in users:
            participant, created = ConversationParticipant.objects.get_or_create(
                conversation_id=conversation_id,
                user=target,
                defaults={"role": ConversationParticipant.Role.MEMBER, "is_active": True},
            )
            if created:
                added_users.append(target)
            elif not participant.is_active:
                participant.is_active = True
                participant.left_at = None
                participant.role = ConversationParticipant.Role.MEMBER
                participant.save(update_fields=["is_active", "left_at", "role"])
                added_users.append(target)

    for target in added_users:
        queue_notification(
            recipient_id=target.id,
            actor_id=actor.id,
            notification_type=Notification.Type.GROUP_MEMBER_ADDED,
            title=f"Added to {membership.conversation.title}",
            body=f"{actor.username} added you to {membership.conversation.  title}.",
            data={"conversation_id": str(conversation_id)},
            dedupe_key=f"group_added:{conversation_id}:{target.id}",
        )

    if added_users:
        _bump_group_encryption_epoch(conversation_id, "member_added")

    return added_users


def remove_group_member(actor, conversation_id, target_user_id: int) -> None:
    if actor.id == target_user_id:
        raise ValidationError({"detail": "Use the leave endpoint to exit a group yourself."})

    actor_membership = get_active_membership(conversation_id, actor.id)
    _require_group_admin(actor_membership)

    target_membership = ConversationParticipant.objects.filter(
        conversation_id=conversation_id,
        user_id=target_user_id,
        is_active=True,
    ).first()
    if not target_membership:
        raise NotFound("Member not found in this group.")

    if target_membership.role == ConversationParticipant.Role.OWNER:
        raise PermissionDenied("The group owner cannot be removed.")

    if (
        actor_membership.role == ConversationParticipant.Role.ADMIN
        and target_membership.role == ConversationParticipant.Role.ADMIN
    ):
        raise PermissionDenied("Admins cannot remove other admins.")

    target_membership.is_active = False
    target_membership.left_at = timezone.now()
    target_membership.role = ConversationParticipant.Role.MEMBER
    target_membership.save(update_fields=["is_active", "left_at", "role"])
    _bump_group_encryption_epoch(conversation_id, "member_removed")


def change_group_member_role(actor, conversation_id, target_user_id: int, new_role: str) -> ConversationParticipant:
    actor_membership = get_active_membership(conversation_id, actor.id)
    if actor_membership.conversation.type != Conversation.Type.GROUP:
        raise ValidationError({"detail": "Roles only apply to group conversations."})
    if actor_membership.role != ConversationParticipant.Role.OWNER:
        raise PermissionDenied("Only the group owner can change member roles.")

    if actor.id == target_user_id:
        raise ValidationError({"detail": "You cannot change your own owner role here."})

    if new_role not in (
        ConversationParticipant.Role.ADMIN,
        ConversationParticipant.Role.MEMBER,
    ):
        raise ValidationError({"role": "Role must be 'admin' or 'member'."})

    target_membership = ConversationParticipant.objects.filter(
        conversation_id=conversation_id,
        user_id=target_user_id,
        is_active=True,
    ).first()
    if not target_membership:
        raise NotFound("Member not found in this group.")

    target_membership.role = new_role
    target_membership.save(update_fields=["role"])
    return target_membership

    queue_notification(
        recipient_id=target_user_id,
        actor_id=actor.id,
        notification_type=Notification.Type.GROUP_ROLE_CHANGED,
        title=f"Group role updated in {actor_membership.conversation.title}",
        body=f"Your role was changed to {new_role}.",
        data={"conversation_id": str(conversation_id), "role": new_role},
    )



def leave_group_conversation(user, conversation_id) -> None:
    with transaction.atomic():
        membership = (
            ConversationParticipant.objects.select_for_update()
            .select_related("conversation")
            .filter(
                conversation_id=conversation_id,
                user_id=user.id,
                is_active=True,
            )
            .first()
        )
        if not membership:
            raise NotFound("Conversation not found.")

        if membership.conversation.type != Conversation.Type.GROUP:
            raise ValidationError({"detail": "You can only leave group conversations."})

        was_owner = membership.role == ConversationParticipant.Role.OWNER
        membership.is_active = False
        membership.left_at = timezone.now()
        membership.role = ConversationParticipant.Role.MEMBER
        membership.save(update_fields=["is_active", "left_at", "role"])

        if was_owner:
            successor = (
                ConversationParticipant.objects.select_for_update()
                .filter(conversation_id=conversation_id, is_active=True)
                .annotate(
                    role_priority=Case(
                        When(role=ConversationParticipant.Role.ADMIN, then=0),
                        default=1,
                        output_field=IntegerField(),
                    )
                )
                .order_by("role_priority", "joined_at")
                .first()
            )
            if successor:
                successor.role = ConversationParticipant.Role.OWNER
                successor.save(update_fields=["role"])
    _bump_group_encryption_epoch(conversation_id, "member_left")

def _bump_group_encryption_epoch(conversation_id, reason: str) -> None:
    updated = Conversation.objects.filter(
        id=conversation_id,
        type=Conversation.Type.GROUP,
    ).update(encryption_epoch=F("encryption_epoch") + 1)
    if not updated:
        return
    conv = Conversation.objects.filter(id=conversation_id).first()
    if conv:
        broadcast_to_conversation(
            conv.id,
            "conversation.key_rotation_required",
            {
                "conversation_id": str(conv.id),
                "encryption_epoch": conv.encryption_epoch,
                "reason": reason,
            },
        )


