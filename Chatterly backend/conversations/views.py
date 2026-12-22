from django.db.models import Count, OuterRef, Subquery
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from messaging.models import Message, MessageHiddenForUser, MessageReceipt, PinnedMessage

from .serializers import (
    AddGroupMembersSerializer,
    ArchiveConversationSerializer,
    ChangeMemberRoleSerializer,
    ConversationSerializer,
    DirectConversationCreateSerializer,
    GroupConversationCreateSerializer,
    GroupConversationUpdateSerializer,
    MuteConversationSerializer,
    DisappearingSettingsSerializer,
)
from .services import (
    add_group_members,
    change_group_member_role,
    create_group_conversation,
    get_active_membership,
    get_or_create_direct_conversation,
    leave_group_conversation,
    remove_group_member,
    update_group_conversation,
)
from messaging.realtime import broadcast_to_conversation
from .models import Conversation, ConversationParticipant


def _serialize_conversations(conversations, request):
    conv_ids = [c.id for c in conversations]
    if not conv_ids:
        return []

    hidden_msg_ids = MessageHiddenForUser.objects.filter(
        user=request.user,
        message__conversation_id__in=conv_ids,
    ).values_list("message_id", flat=True)

    unread_rows = (
        MessageReceipt.objects.filter(
            user=request.user,
            read_at__isnull=True,
            message__conversation_id__in=conv_ids,
            message__deleted_for_everyone_at__isnull=True,
        )
        .exclude(message_id__in=hidden_msg_ids)
        .values("message__conversation_id")
        .annotate(total=Count("id"))
    )
    unread_counts = {row["message__conversation_id"]: row["total"] for row in unread_rows}

    pinned_rows = (
        PinnedMessage.objects.filter(conversation_id__in=conv_ids)
        .values("conversation_id")
        .annotate(total=Count("id"))
    )
    pinned_counts = {row["conversation_id"]: row["total"] for row in pinned_rows}

    latest_msg_subquery = (
        Message.objects.filter(conversation_id=OuterRef("conversation_id"))
        .exclude(id__in=hidden_msg_ids)
        .order_by("-created_at", "-id")
        .values("id")[:1]
    )
    latest_ids = (
        Message.objects.filter(conversation_id__in=conv_ids, id__in=Subquery(latest_msg_subquery))
        .select_related("sender")
    )
    last_messages = {m.conversation_id: m for m in latest_ids}

    return ConversationSerializer(
        conversations,
        many=True,
        context={
            "request": request,
            "unread_counts": unread_counts,
            "pinned_counts": pinned_counts,
            "last_messages": last_messages,
        },
    ).data


class ConversationListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        archived_param = str(request.query_params.get("archived", "")).lower()
        base_filter = {
            "participants__user": request.user,
            "participants__is_active": True,
        }
        if archived_param == "true":
            base_filter["participants__is_archived"] = True
        elif archived_param != "all":
            base_filter["participants__is_archived"] = False

        conversations = list(
            Conversation.objects.filter(**base_filter)
            .prefetch_related("participants__user__privacy_settings")
            .distinct()
            .order_by("-last_message_at", "-created_at")
        )
        data = _serialize_conversations(conversations, request)
        return Response({"results": data, "count": len(data)})


class DirectConversationView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = DirectConversationCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        conversation, created = get_or_create_direct_conversation(
            user=request.user,
            target_user_id=serializer.validated_data["user_id"],
        )
        conversation = (
            Conversation.objects.prefetch_related("participants__user__privacy_settings")
            .get(id=conversation.id)
        )
        payload = _serialize_conversations([conversation], request)[0]
        return Response(
            payload,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class GroupConversationCreateView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = GroupConversationCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        conversation = create_group_conversation(
            creator=request.user,
            title=serializer.validated_data["title"],
            description=serializer.validated_data.get("description", ""),
            avatar=serializer.validated_data.get("avatar"),
            member_ids=serializer.validated_data["member_ids"],
        )
        conversation = (
            Conversation.objects.prefetch_related("participants__user__privacy_settings")
            .get(id=conversation.id)
        )
        payload = _serialize_conversations([conversation], request)[0]
        return Response(payload, status=status.HTTP_201_CREATED)


class ConversationDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, conversation_id):
        get_active_membership(conversation_id, request.user.id)
        conversation = (
            Conversation.objects.prefetch_related("participants__user__privacy_settings")
            .get(id=conversation_id)
        )
        payload = _serialize_conversations([conversation], request)[0]
        return Response(payload)

    def patch(self, request, conversation_id):
        serializer = GroupConversationUpdateSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)

        conversation = update_group_conversation(
            user=request.user,
            conversation_id=conversation_id,
            validated_data=serializer.validated_data,
        )
        conversation = (
            Conversation.objects.prefetch_related("participants__user__privacy_settings")
            .get(id=conversation.id)
        )
        payload = _serialize_conversations([conversation], request)[0]
        return Response(payload)


class GroupMembersAddView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, conversation_id):
        serializer = AddGroupMembersSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        added = add_group_members(
            actor=request.user,
            conversation_id=conversation_id,
            user_ids=serializer.validated_data["user_ids"],
        )
        conversation = (
            Conversation.objects.prefetch_related("participants__user__privacy_settings")
            .get(id=conversation_id)
        )
        payload = _serialize_conversations([conversation], request)[0]
        return Response(
            {
                "message": f"Added {len(added)} member(s) to the group.",
                "added_user_ids": [u.id for u in added],
                "conversation": payload,
            },
            status=status.HTTP_200_OK,
        )


class GroupMemberRemoveView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, conversation_id, user_id: int):
        remove_group_member(
            actor=request.user,
            conversation_id=conversation_id,
            target_user_id=user_id,
        )
        return Response({"message": "Member removed from group."}, status=status.HTTP_200_OK)


class GroupMemberRoleView(APIView):
    permission_classes = [IsAuthenticated]

    def patch(self, request, conversation_id, user_id: int):
        serializer = ChangeMemberRoleSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        participant = change_group_member_role(
            actor=request.user,
            conversation_id=conversation_id,
            target_user_id=user_id,
            new_role=serializer.validated_data["role"],
        )
        return Response(
            {
                "message": "Member role updated.",
                "user_id": participant.user_id,
                "role": participant.role,
            },
            status=status.HTTP_200_OK,
        )


class LeaveGroupView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, conversation_id):
        leave_group_conversation(request.user, conversation_id)
        return Response({"message": "You have left the group."}, status=status.HTTP_200_OK)


class MuteConversationView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, conversation_id):
        serializer = MuteConversationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        membership = get_active_membership(conversation_id, request.user.id)
        membership.is_muted = serializer.validated_data["is_muted"]
        membership.save(update_fields=["is_muted"])
        return Response({"is_muted": membership.is_muted}, status=status.HTTP_200_OK)


class ArchiveConversationView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, conversation_id):
        serializer = ArchiveConversationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        membership = get_active_membership(conversation_id, request.user.id)
        is_archived = serializer.validated_data["is_archived"]
        membership.is_archived = is_archived
        membership.archived_at = timezone.now() if is_archived else None
        membership.save(update_fields=["is_archived", "archived_at"])
        return Response(
            {
                "is_archived": membership.is_archived,
                "archived_at": membership.archived_at.isoformat() if membership.archived_at else None,
            },
            status=status.HTTP_200_OK,
        )

class DisappearingMessagesSettingView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, conversation_id):
        serializer = DisappearingSettingsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        membership = get_active_membership(conversation_id, request.user.id)
        conv = membership.conversation
        if conv.type == Conversation.Type.GROUP and membership.role not in (
            ConversationParticipant.Role.OWNER,
            ConversationParticipant.Role.ADMIN,
        ):
            raise PermissionDenied("Only group owners or admins can change disappearing message settings.")

        conv.disappearing_seconds = serializer.validated_data["disappearing_seconds"]
        conv.save(update_fields=["disappearing_seconds", "updated_at"])
        broadcast_to_conversation(
            conv.id,
            "conversation.disappearing_updated",
            {
                "conversation_id": str(conv.id),
                "disappearing_seconds": conv.disappearing_seconds,
                "updated_by_id": request.user.id,
            },
        )
        return Response({"disappearing_seconds": conv.disappearing_seconds}, status=status.HTTP_200_OK)
