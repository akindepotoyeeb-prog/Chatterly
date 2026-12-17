from collections import OrderedDict
from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from friends.services import are_friends, is_blocked_between
from .models import StatusMute
from .serializers import (
    MutedStatusUserSerializer,
    StatusAudienceUpdateSerializer,
    StatusCreateSerializer,
    StatusOwnerSerializer,
    StatusReactionInputSerializer,
    StatusReplySerializer,
    StatusSerializer,
    StatusViewerSerializer,
)
from .services import (
    create_status,
    delete_own_status,
    get_own_active_statuses,
    get_status_by_id_for_user,
    get_status_viewers,
    get_visible_friend_statuses,
    mute_user_statuses,
    react_to_status,
    record_status_view,
    remove_status_reaction,
    reply_to_status,
    unmute_user_statuses,
    update_status_audience,
)


User = get_user_model()


class StatusCreateView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request):
        serializer = StatusCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        status_obj = create_status(
            owner=request.user,
            status_type=serializer.validated_data["status_type"],
            text_content=serializer.validated_data.get("text_content", ""),
            media_file=serializer.validated_data.get("media_file"),
            background_color=serializer.validated_data.get("background_color", "#0f172a"),
            font_style=serializer.validated_data.get("font_style", "sans"),
            privacy_type=serializer.validated_data["privacy_type"],
            excluded_user_ids=serializer.validated_data.get("excluded_user_ids", []),
            included_user_ids=serializer.validated_data.get("included_user_ids", []),
        )
        out = StatusSerializer(status_obj, context={"request": request}).data
        return Response(out, status=status.HTTP_201_CREATED)


class MyStatusesView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        statuses = list(get_own_active_statuses(request.user))
        data = StatusSerializer(statuses, many=True, context={"request": request}).data
        return Response({"results": data, "count": len(data)})


class FriendStatusFeedView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        include_muted = str(request.query_params.get("include_muted", "")).lower() == "true"
        statuses = list(
            get_visible_friend_statuses(
                viewer=request.user,
                include_muted=include_muted,
            )
        )
        muted_owner_ids = set(
            StatusMute.objects.filter(muter=request.user).values_list("muted_user_id", flat=True)
        )

        grouped = OrderedDict()
        for item in statuses:
            owner = item.owner
            if owner.id not in grouped:
                grouped[owner.id] = {
                    "user": StatusOwnerSerializer(owner, context={"request": request}).data,
                    "is_muted": owner.id in muted_owner_ids,
                    "statuses": [],
                }
            grouped[owner.id]["statuses"].append(
                StatusSerializer(item, context={"request": request}).data
            )

        feed_groups = []
        for group in grouped.values():
            group_statuses = group["statuses"]
            unviewed_count = sum(1 for s in group_statuses if not s["has_viewed"])
            group["total_count"] = len(group_statuses)
            group["unviewed_count"] = unviewed_count
            group["has_unviewed"] = unviewed_count > 0
            group["latest_created_at"] = group_statuses[-1]["created_at"]
            feed_groups.append(group)

        # Sort users with unviewed stories first, ordered by most recent update
        feed_groups.sort(
            key=lambda g: (0 if g["has_unviewed"] else 1, g["latest_created_at"]),
        )
        # Keep unviewed group block sorted newest-first
        unviewed_groups = sorted(
            [g for g in feed_groups if g["has_unviewed"]],
            key=lambda g: g["latest_created_at"],
            reverse=True,
        )
        viewed_groups = sorted(
            [g for g in feed_groups if not g["has_unviewed"]],
            key=lambda g: g["latest_created_at"],
            reverse=True,
        )
        final_groups = unviewed_groups + viewed_groups

        return Response({"results": final_groups, "count": len(final_groups)})


class UserStatusesView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, user_id: int):
        if user_id == request.user.id:
            statuses = list(get_own_active_statuses(request.user))
            data = StatusSerializer(statuses, many=True, context={"request": request}).data
            return Response(
                {
                    "user": StatusOwnerSerializer(request.user, context={"request": request}).data,
                    "results": data,
                    "count": len(data),
                }
            )

        target_user = User.objects.filter(
            id=user_id,
            is_active=True,
            email_verified=True,
        ).first()
        if not target_user:
            raise NotFound("User not found.")

        if is_blocked_between(request.user.id, target_user.id):
            raise PermissionDenied("You cannot view this user's statuses.")

        if not are_friends(request.user.id, target_user.id):
            raise PermissionDenied("You must be friends to view this user's statuses.")

        statuses = list(
            get_visible_friend_statuses(
                viewer=request.user,
                include_muted=True,
                target_owner_id=target_user.id,
            )
        )
        data = StatusSerializer(statuses, many=True, context={"request": request}).data
        return Response(
            {
                "user": StatusOwnerSerializer(target_user, context={"request": request}).data,
                "results": data,
                "count": len(data),
            }
        )


class StatusDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, status_id):
        status_obj = get_status_by_id_for_user(request.user, status_id)
        return Response(StatusSerializer(status_obj, context={"request": request}).data)

    def patch(self, request, status_id):
        serializer = StatusAudienceUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        updated = update_status_audience(
            owner=request.user,
            status_id=status_id,
            privacy_type=serializer.validated_data["privacy_type"],
            excluded_user_ids=serializer.validated_data.get("excluded_user_ids", []),
            included_user_ids=serializer.validated_data.get("included_user_ids", []),
        )
        return Response(StatusSerializer(updated, context={"request": request}).data)

    def delete(self, request, status_id):
        delete_own_status(request.user, status_id)
        return Response({"message": "Status deleted successfully."}, status=status.HTTP_200_OK)


class StatusViewRecordView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, status_id):
        status_obj, newly_recorded = record_status_view(request.user, status_id)
        return Response(
            {
                "recorded": newly_recorded,
                "status": StatusSerializer(status_obj, context={"request": request}).data,
            },
            status=status.HTTP_200_OK,
        )


class StatusViewersListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, status_id):
        viewers_qs = list(get_status_viewers(request.user, status_id))
        data = StatusViewerSerializer(
            viewers_qs,
            many=True,
            context={"request": request},
        ).data
        return Response({"results": data, "count": len(data)})


class StatusReactionView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, status_id):
        serializer = StatusReactionInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        status_obj = react_to_status(
            viewer=request.user,
            status_id=status_id,
            emoji=serializer.validated_data["emoji"],
        )
        return Response(
            StatusSerializer(status_obj, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )

    def delete(self, request, status_id):
        status_obj = remove_status_reaction(request.user, status_id)
        return Response(
            StatusSerializer(status_obj, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )


class StatusReplyView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, status_id):
        serializer = StatusReplySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        result = reply_to_status(
            viewer=request.user,
            status_id=status_id,
            content=serializer.validated_data["content"],
            client_msg_id=serializer.validated_data.get("client_msg_id"),
        )
        return Response(
            result,
            status=status.HTTP_201_CREATED if result["created"] else status.HTTP_200_OK,
        )


class MutedStatusUsersListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        mutes = (
            StatusMute.objects.filter(muter=request.user)
            .select_related("muted_user", "muted_user__privacy_settings")
            .order_by("-created_at")
        )
        data = MutedStatusUserSerializer(mutes, many=True, context={"request": request}).data
        return Response({"results": data, "count": len(data)})


class MuteUserStatusView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, user_id: int):
        mute_obj = mute_user_statuses(request.user, user_id)
        return Response(
            {
                "message": "User statuses muted.",
                "mute": MutedStatusUserSerializer(mute_obj, context={"request": request}).data,
            },
            status=status.HTTP_200_OK,
        )

    def delete(self, request, user_id: int):
        unmute_user_statuses(request.user, user_id)
        return Response({"message": "User statuses unmuted."}, status=status.HTTP_200_OK)
