from django.contrib.auth import get_user_model
from django.db.models import Q
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import FriendRequest, UserBlock
from .serializers import (
    BlockUserSerializer,
    FriendRequestSerializer,
    FriendUserSummarySerializer,
    SendFriendRequestSerializer,
    UserBlockSerializer,
)
from .services import (
    accept_friend_request,
    block_user,
    cancel_friend_request,
    get_blocked_user_ids,
    get_friend_ids,
    get_relationship_status,
    reject_friend_request,
    send_friend_request,
    unblock_user,
    unfriend_user,
)

User = get_user_model()


class FriendListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        friend_ids = get_friend_ids(request.user.id)
        friends = (
            User.objects.select_related("privacy_settings")
            .filter(id__in=friend_ids, is_active=True)
            .order_by("first_name", "last_name", "username")
        )
        serializer = FriendUserSummarySerializer(
            friends,
            many=True,
            context={"request": request, "is_friend": True},
        )
        return Response({"results": serializer.data, "count": len(serializer.data)})


class UnfriendView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, user_id: int):
        unfriend_user(request.user, user_id)
        return Response({"message": "Friend removed successfully."}, status=status.HTTP_200_OK)


class IncomingFriendRequestsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        qs = (
            FriendRequest.objects.select_related(
                "sender", "sender__privacy_settings", "receiver", "receiver__privacy_settings"
            )
            .filter(receiver=request.user, status=FriendRequest.Status.PENDING)
            .order_by("-created_at")
        )
        serializer = FriendRequestSerializer(qs, many=True, context={"request": request})
        return Response({"results": serializer.data, "count": len(serializer.data)})


class OutgoingFriendRequestsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        qs = (
            FriendRequest.objects.select_related(
                "sender", "sender__privacy_settings", "receiver", "receiver__privacy_settings"
            )
            .filter(sender=request.user, status=FriendRequest.Status.PENDING)
            .order_by("-created_at")
        )
        serializer = FriendRequestSerializer(qs, many=True, context={"request": request})
        return Response({"results": serializer.data, "count": len(serializer.data)})


class SendFriendRequestView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = SendFriendRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        friend_request, auto_accepted = send_friend_request(
            sender=request.user,
            receiver_id=serializer.validated_data["receiver_id"],
        )
        out = FriendRequestSerializer(friend_request, context={"request": request}).data
        message = (
            "Friend request accepted automatically because this user had already requested you."
            if auto_accepted
            else "Friend request sent."
        )
        return Response(
            {
                "message": message,
                "auto_accepted": auto_accepted,
                "friend_request": out,
            },
            status=status.HTTP_200_OK if auto_accepted else status.HTTP_201_CREATED,
        )


class AcceptFriendRequestView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, request_id: int):
        friend_request = accept_friend_request(request.user, request_id)
        return Response(
            {
                "message": "Friend request accepted.",
                "friend_request": FriendRequestSerializer(
                    friend_request, context={"request": request}
                ).data,
            },
            status=status.HTTP_200_OK,
        )


class RejectFriendRequestView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, request_id: int):
        friend_request = reject_friend_request(request.user, request_id)
        return Response(
            {
                "message": "Friend request rejected.",
                "friend_request": FriendRequestSerializer(
                    friend_request, context={"request": request}
                ).data,
            },
            status=status.HTTP_200_OK,
        )


class CancelFriendRequestView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, request_id: int):
        friend_request = cancel_friend_request(request.user, request_id)
        return Response(
            {
                "message": "Friend request canceled.",
                "friend_request": FriendRequestSerializer(
                    friend_request, context={"request": request}
                ).data,
            },
            status=status.HTTP_200_OK,
        )


class BlockListCreateView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        blocks = (
            UserBlock.objects.select_related("blocked", "blocked__privacy_settings")
            .filter(blocker=request.user)
            .order_by("-created_at")
        )
        serializer = UserBlockSerializer(blocks, many=True, context={"request": request})
        return Response({"results": serializer.data, "count": len(serializer.data)})

    def post(self, request):
        serializer = BlockUserSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        block_record = block_user(request.user, serializer.validated_data["user_id"])
        return Response(
            {
                "message": "User blocked successfully.",
                "block": UserBlockSerializer(block_record, context={"request": request}).data,
            },
            status=status.HTTP_201_CREATED,
        )


class UnblockView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, user_id: int):
        unblock_user(request.user, user_id)
        return Response({"message": "User unblocked successfully."}, status=status.HTTP_200_OK)


class UserSearchView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        query = (request.query_params.get("q") or "").strip()
        if len(query) < 2:
            return Response({"results": [], "count": 0})

        blocked_ids = get_blocked_user_ids(request.user.id)
        friend_ids = set(get_friend_ids(request.user.id))

        users = (
            User.objects.select_related("privacy_settings")
            .filter(is_active=True, email_verified=True)
            .exclude(id=request.user.id)
            .exclude(id__in=blocked_ids)
            .filter(
                Q(username__icontains=query)
                | Q(first_name__icontains=query)
                | Q(last_name__icontains=query)
            )
            .order_by("username")[:20]
        )

        results = []
        for target in users:
            is_friend = target.id in friend_ids
            summary = FriendUserSummarySerializer(
                target,
                context={"request": request, "is_friend": is_friend},
            ).data
            summary["relationship_status"] = get_relationship_status(request.user.id, target.id)
            results.append(summary)

        return Response({"results": results, "count": len(results)})
