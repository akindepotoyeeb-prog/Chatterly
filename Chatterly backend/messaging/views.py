import json
import uuid
from django.db.models import Q
from django.http import FileResponse
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from conversations.services import get_active_membership
from messaging.realtime import broadcast_to_conversation
from .models import Message, MessageHiddenForUser, PinnedMessage
from .pagination import MessagePagination
from .serializers import (
    EditMessageSerializer,
    ForwardMessageSerializer,
    MarkReadSerializer,
    MediaGalleryItemSerializer,
    MessageReactionInputSerializer,
    MessageSerializer,
    PinMessageSerializer,
    PinnedMessageSerializer,
    SendTextMessageSerializer,
)
from .services import (
    consume_attachment_download,
    delete_message_for_everyone,
    delete_message_for_me,
    edit_message,
    forward_message_to_conversations,
    get_conversation_media_gallery,
    list_pinned_messages,
    mark_conversation_delivered,
    mark_conversation_read,
    pin_message,
    react_to_message,
    remove_message_reaction,
    search_messages,
    send_attachment_message,
    send_text_message,
    unpin_message,
)


class ConversationMessagesView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, conversation_id):
        get_active_membership(conversation_id, request.user.id)
        now = timezone.now()

        hidden_ids = MessageHiddenForUser.objects.filter(
            user=request.user,
            message__conversation_id=conversation_id,
        ).values_list("message_id", flat=True)

        pinned_ids = set(
            PinnedMessage.objects.filter(conversation_id=conversation_id).values_list(
                "message_id", flat=True
            )
        )

        queryset = (
            Message.objects.filter(conversation_id=conversation_id)
            .filter(Q(expires_at__isnull=True) | Q(expires_at__gt=now))
            .exclude(id__in=hidden_ids)
            .select_related("sender", "reply_to", "reply_to__sender")
            .prefetch_related("receipts", "attachments", "reactions__user")
            .order_by("-created_at", "-id")
        )

        paginator = MessagePagination()
        page = paginator.paginate_queryset(queryset, request, view=self)
        serializer = MessageSerializer(
            page,
            many=True,
            context={"request": request, "pinned_message_ids": pinned_ids},
        )
        return paginator.get_paginated_response(serializer.data)

    def post(self, request, conversation_id):
        serializer = SendTextMessageSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        message, created = send_text_message(
            sender=request.user,
            conversation_id=conversation_id,
            content=serializer.validated_data.get("content", ""),
            reply_to_id=serializer.validated_data.get("reply_to_id"),
            client_msg_id=serializer.validated_data.get("client_msg_id"),
            is_encrypted=serializer.validated_data.get("is_encrypted", False),
            encryption_version=serializer.validated_data.get("encryption_version", 0),
            sender_device_id=serializer.validated_data.get("sender_device_id"),
            encrypted_payload=serializer.validated_data.get("encrypted_payload") or {},
        )
        out = MessageSerializer(message, context={"request": request}).data
        if created:
            broadcast_to_conversation(conversation_id, "message.new", {"message": out})
        return Response(
            out,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class ConversationAttachmentUploadView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request, conversation_id):
        files = request.FILES.getlist("files")
        if not files and "file" in request.FILES:
            files = [request.FILES["file"]]

        explicit_type = (request.data.get("attachment_type") or "").strip().lower() or None
        content = request.data.get("content", "")
        reply_to_id = request.data.get("reply_to_id") or None
        client_msg_id = request.data.get("client_msg_id") or None

        is_encrypted = str(request.data.get("is_encrypted", "")).lower() in ("1", "true")
        is_view_once = str(request.data.get("is_view_once", "")).lower() in ("1", "true")
        raw_enc_ver = request.data.get("encryption_version")
        encryption_version = int(raw_enc_ver) if raw_enc_ver not in (None, "") else 0
        raw_dev_id = request.data.get("sender_device_id") or None
        sender_device_id = uuid.UUID(str(raw_dev_id)) if raw_dev_id else None

        raw_envelope = request.data.get("encrypted_payload")
        encrypted_payload = {}
        if raw_envelope:
            if isinstance(raw_envelope, dict):
                encrypted_payload = raw_envelope
            elif isinstance(raw_envelope, str):
                try:
                    parsed_env = json.loads(raw_envelope)
                    if isinstance(parsed_env, dict):
                        encrypted_payload = parsed_env
                except ValueError as exc:
                    raise ValidationError({"encrypted_payload": "Invalid encrypted_payload JSON."}) from exc

        raw_duration = request.data.get("duration_seconds")
        duration_seconds = int(raw_duration) if raw_duration not in (None, "") else None

        raw_waveform = request.data.get("waveform")
        waveform = None
        if raw_waveform:
            if isinstance(raw_waveform, list):
                waveform = raw_waveform
            elif isinstance(raw_waveform, str):
                try:
                    parsed = json.loads(raw_waveform)
                    if isinstance(parsed, list):
                        waveform = parsed
                except ValueError as exc:
                    raise ValidationError({"waveform": "Invalid waveform JSON."}) from exc

        message, created = send_attachment_message(
            sender=request.user,
            conversation_id=conversation_id,
            files=files,
            content=content,
            explicit_type=explicit_type,
            reply_to_id=reply_to_id,
            client_msg_id=client_msg_id,
            duration_seconds=duration_seconds,
            waveform=waveform,
            is_encrypted=is_encrypted,
            is_view_once=is_view_once,
            encryption_version=encryption_version,
            sender_device_id=sender_device_id,
            encrypted_payload=encrypted_payload,
        )

        serialized = MessageSerializer(message, context={"request": request}).data
        if created:
            broadcast_to_conversation(
                conversation_id,
                "message.new",
                {"message": serialized},
            )

        return Response(
            serialized,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class AttachmentDownloadView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, attachment_id):
        file_handle, content_type, file_name = consume_attachment_download(
            request.user, attachment_id
        )
        inline = str(request.query_params.get("inline", "")).lower() in ("1", "true")
        return FileResponse(
            file_handle,
            content_type=content_type,
            as_attachment=not inline,
            filename=file_name,
        )


class MessageEditView(APIView):
    permission_classes = [IsAuthenticated]

    def patch(self, request, message_id):
        serializer = EditMessageSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        message = edit_message(
            user=request.user,
            message_id=message_id,
            new_content=serializer.validated_data["content"],
        )
        serialized = MessageSerializer(message, context={"request": request}).data
        broadcast_to_conversation(
            message.conversation_id,
            "message.edited",
            {"message": serialized},
        )
        return Response(serialized, status=status.HTTP_200_OK)


class MessageDeleteForMeView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, message_id):
        delete_message_for_me(request.user, message_id)
        return Response({"message": "Message deleted for you."}, status=status.HTTP_200_OK)


class MessageDeleteForEveryoneView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, message_id):
        message = delete_message_for_everyone(request.user, message_id)
        serialized = MessageSerializer(message, context={"request": request}).data
        broadcast_to_conversation(
            message.conversation_id,
            "message.deleted",
            {"message": serialized, "message_id": str(message.id)},
        )
        return Response(serialized, status=status.HTTP_200_OK)


class MessageReactionView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, message_id):
        serializer = MessageReactionInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        message = react_to_message(
            user=request.user,
            message_id=message_id,
            emoji=serializer.validated_data["emoji"],
        )
        serialized = MessageSerializer(message, context={"request": request}).data
        broadcast_to_conversation(
            message.conversation_id,
            "message.reaction",
            {
                "conversation_id": str(message.conversation_id),
                "message_id": str(message.id),
                "reactions": serialized["reactions"],
            },
        )
        return Response(serialized, status=status.HTTP_200_OK)

    def delete(self, request, message_id):
        message = remove_message_reaction(user=request.user, message_id=message_id)
        serialized = MessageSerializer(message, context={"request": request}).data
        broadcast_to_conversation(
            message.conversation_id,
            "message.reaction",
            {
                "conversation_id": str(message.conversation_id),
                "message_id": str(message.id),
                "reactions": serialized["reactions"],
            },
        )
        return Response(serialized, status=status.HTTP_200_OK)


class MessageForwardView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, message_id):
        serializer = ForwardMessageSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        forwarded_messages = forward_message_to_conversations(
            sender=request.user,
            message_id=message_id,
            target_conversation_ids=serializer.validated_data["conversation_ids"],
        )

        results = []
        for msg in forwarded_messages:
            serialized = MessageSerializer(msg, context={"request": request}).data
            broadcast_to_conversation(
                msg.conversation_id,
                "message.new",
                {"message": serialized},
            )
            results.append(serialized)

        return Response(
            {"results": results, "count": len(results)},
            status=status.HTTP_201_CREATED,
        )

class ConversationPinsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, conversation_id):
        pins = list_pinned_messages(request.user, conversation_id)
        data = PinnedMessageSerializer(pins, many=True, context={"request": request}).data
        return Response({"results": data, "count": len(data)})

    def post(self, request, conversation_id):
        serializer = PinMessageSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        pin_obj, created = pin_message(
            user=request.user,
            conversation_id=conversation_id,
            message_id=serializer.validated_data["message_id"],
        )
        serialized = PinnedMessageSerializer(pin_obj, context={"request": request}).data
        if created:
            broadcast_to_conversation(
                conversation_id,
                "message.pinned",
                {"pin": serialized},
            )
        return Response(
            serialized,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

class ConversationPinDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, conversation_id, message_id):
        unpin_message(
            user=request.user,
            conversation_id=conversation_id,
            message_id=message_id,
        )
        broadcast_to_conversation(
            conversation_id,
            "message.unpinned",
            {"conversation_id": str(conversation_id), "message_id": str(message_id)},
        )
        return Response({"message": "Message unpinned."}, status=status.HTTP_200_OK)


class MessageSearchView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        query_text = request.query_params.get("q", "")
        raw_conv_id = request.query_params.get("conversation_id")
        conversation_id = None
        if raw_conv_id:
            try:
                conversation_id = uuid.UUID(str(raw_conv_id))
            except (ValueError, TypeError) as exc:
                raise ValidationError({"conversation_id": "Invalid conversation UUID."}) from exc

        raw_sender = request.query_params.get("sender_id")
        sender_id = None
        if raw_sender:
            try:
                sender_id = int(raw_sender)
            except (TypeError, ValueError) as exc:
                raise ValidationError({"sender_id": "sender_id must be an integer."}) from exc

        message_type = (request.query_params.get("message_type") or "").strip().lower() or None
        if message_type and message_type not in Message.MessageType.values:
            raise ValidationError({"message_type": "Invalid message_type filter."})

        raw_has_att = (request.query_params.get("has_attachment") or "").strip().lower()
        has_attachment = None
        if raw_has_att in ("true", "1"):
            has_attachment = True
        elif raw_has_att in ("false", "0"):
            has_attachment = False

        raw_from = request.query_params.get("date_from")
        date_from = parse_datetime(raw_from) if raw_from else None
        if raw_from and date_from is None:
            raise ValidationError({"date_from": "Use ISO-8601 datetime format."})

        raw_to = request.query_params.get("date_to")
        date_to = parse_datetime(raw_to) if raw_to else None
        if raw_to and date_to is None:
            raise ValidationError({"date_to": "Use ISO-8601 datetime format."})

        qs = search_messages(
            user=request.user,
            query_text=query_text,
            conversation_id=conversation_id,
            sender_id=sender_id,
            message_type=message_type,
            has_attachment=has_attachment,
            date_from=date_from,
            date_to=date_to,
        )

        paginator = MessagePagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        serializer = MessageSerializer(page, many=True, context={"request": request})
        return paginator.get_paginated_response(serializer.data)


class ConversationMediaGalleryView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, conversation_id):
        category = (request.query_params.get("type") or "").strip().lower() or None
        if category and category not in ("image", "video", "document", "voice"):
            raise ValidationError({"type": "Type must be image, video, document, or voice."})

        qs = get_conversation_media_gallery(
            user=request.user,
            conversation_id=conversation_id,
            category=category,
        )

        paginator = MessagePagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        serializer = MediaGalleryItemSerializer(page, many=True, context={"request": request})
        return paginator.get_paginated_response(serializer.data)


class MarkConversationDeliveredView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, conversation_id):
        message_ids = mark_conversation_delivered(request.user, conversation_id)
        return Response(
            {"delivered_message_ids": message_ids, "count": len(message_ids)},
            status=status.HTTP_200_OK,
        )


class MarkConversationReadView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, conversation_id):
        serializer = MarkReadSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)

        message_ids = mark_conversation_read(
            user=request.user,
            conversation_id=conversation_id,
            up_to_message_id=serializer.validated_data.get("up_to_message_id"),
        )
        return Response(
            {"read_message_ids": message_ids, "count": len(message_ids)},
            status=status.HTTP_200_OK,
        )
