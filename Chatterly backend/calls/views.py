import uuid
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import ACTIVE_CALL_STATUSES, CallSession
from .serializers import (
    CallHistoryItemSerializer,
    CallSessionSerializer,
    InitiateCallSerializer,
)
from .services import (
    accept_call,
    build_session_connection_bundle,
    cancel_call,
    end_call,
    get_authorized_call,
    get_call_history_for_user,
    initiate_call,
    join_group_call,
    leave_group_call,
    reject_call,
)
from .webrtc import build_ice_servers_payload, get_sfu_config


class CallHistoryPagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = "page_size"
    max_page_size = 100


class IceServersConfigView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        payload = build_ice_servers_payload(request.user.id)
        payload["sfu"] = get_sfu_config()
        return Response(payload, status=status.HTTP_200_OK)


class InitiateCallView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = InitiateCallSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        call = initiate_call(
            initiator=request.user,
            conversation_id=serializer.validated_data["conversation_id"],
            call_type=serializer.validated_data["call_type"],
        )
        data = CallSessionSerializer(call, context={"request": request}).data
        data["connection"] = build_session_connection_bundle(call, request.user)
        return Response(data, status=status.HTTP_201_CREATED)


class ActiveCallsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        qs = (
            CallSession.objects.filter(
                status__in=ACTIVE_CALL_STATUSES,
                conversation__participants__user=request.user,
                conversation__participants__is_active=True,
            )
            .select_related("conversation", "initiator")
            .prefetch_related("participants__user__privacy_settings")
            .distinct()
            .order_by("-created_at")
        )

        raw_conv_id = request.query_params.get("conversation_id")
        if raw_conv_id:
            try:
                conv_uuid = uuid.UUID(str(raw_conv_id))
            except (ValueError, TypeError) as exc:
                raise ValidationError({"conversation_id": "Invalid conversation UUID."}) from exc
            qs = qs.filter(conversation_id=conv_uuid)

        calls = list(qs)
        data = CallSessionSerializer(calls, many=True, context={"request": request}).data
        return Response({"results": data, "count": len(data)}, status=status.HTTP_200_OK)


class CallDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, call_id):
        call, _ = get_authorized_call(request.user, call_id)
        data = CallSessionSerializer(call, context={"request": request}).data
        if call.is_live:
            data["connection"] = build_session_connection_bundle(call, request.user)
        return Response(data, status=status.HTTP_200_OK)


class AcceptCallView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, call_id):
        call = accept_call(request.user, call_id)
        data = CallSessionSerializer(call, context={"request": request}).data
        data["connection"] = build_session_connection_bundle(call, request.user)
        return Response(data, status=status.HTTP_200_OK)


class RejectCallView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, call_id):
        call = reject_call(request.user, call_id)
        return Response(
            CallSessionSerializer(call, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )


class CancelCallView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, call_id):
        call = cancel_call(request.user, call_id)
        return Response(
            CallSessionSerializer(call, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )


class EndCallView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, call_id):
        call = end_call(request.user, call_id)
        return Response(
            CallSessionSerializer(call, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )


class JoinGroupCallView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, call_id):
        call = join_group_call(request.user, call_id)
        data = CallSessionSerializer(call, context={"request": request}).data
        data["connection"] = build_session_connection_bundle(call, request.user)
        return Response(data, status=status.HTTP_200_OK)


class LeaveGroupCallView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, call_id):
        call = leave_group_call(request.user, call_id)
        return Response(
            CallSessionSerializer(call, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )


class CallHistoryView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        direction = (request.query_params.get("filter") or "all").strip().lower()
        if direction not in ("all", "incoming", "outgoing", "missed"):
            raise ValidationError({"filter": "Filter must be all, incoming, outgoing, or missed."})

        call_type = (request.query_params.get("call_type") or "").strip().lower()
        if call_type and call_type not in ("voice", "video"):
            raise ValidationError({"call_type": "call_type must be voice or video."})

        qs = get_call_history_for_user(
            user=request.user,
            direction=direction,
            call_type=call_type,
        )
        paginator = CallHistoryPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        serializer = CallHistoryItemSerializer(
            page,
            many=True,
            context={"request": request},
        )
        return paginator.get_paginated_response(serializer.data)

