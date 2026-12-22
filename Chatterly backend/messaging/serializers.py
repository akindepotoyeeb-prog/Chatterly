from rest_framework import serializers
from .models import Message, MessageAttachment, MessageReaction, PinnedMessage


class MessageAttachmentSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    file = serializers.SerializerMethodField()
    download_url = serializers.SerializerMethodField()
    is_viewed = serializers.SerializerMethodField()

    class Meta:
        model = MessageAttachment
        fields = (
            "id",
            "attachment_type",
            "file",
            "download_url",
            "file_name",
            "file_size",
            "mime_type",
            "width",
            "height",
            "duration_seconds",
            "waveform",
            "is_encrypted",
            "is_view_once",
            "is_viewed",
        )

    def get_is_viewed(self, obj):
        return obj.viewed_at is not None

    def get_file(self, obj):
        if obj.is_view_once or not obj.file:
            return None
        request = self.context.get("request")
        url = obj.file.url
        return request.build_absolute_uri(url) if request else url

    def get_download_url(self, obj):
        path = f"/api/messages/attachments/{obj.id}/download/"
        request = self.context.get("request")
        return request.build_absolute_uri(path) if request else path


class MessageReactionSerializer(serializers.ModelSerializer):
    username = serializers.CharField(source="user.username", read_only=True)

    class Meta:
        model = MessageReaction
        fields = ("user_id", "username", "emoji", "created_at", "updated_at")


class MessageSerializer(serializers.ModelSerializer):
    sender = serializers.SerializerMethodField()
    reply_to = serializers.SerializerMethodField()
    attachments = MessageAttachmentSerializer(many=True, read_only=True)
    reactions = MessageReactionSerializer(many=True, read_only=True)
    delivery_status = serializers.SerializerMethodField()
    is_deleted = serializers.SerializerMethodField()
    is_pinned = serializers.SerializerMethodField()

    class Meta:
        model = Message
        fields = (
            "id",
            "conversation_id",
            "client_msg_id",
            "sender",
            "message_type",
            "content",
            "is_encrypted",
            "encryption_version",
            "sender_device_id",
            "encrypted_payload",
            "expires_at",
            "reply_to",
            "metadata",
            "attachments",
            "reactions",
            "delivery_status",
            "is_pinned",
            "edited_at",
            "is_deleted",
            "deleted_for_everyone_at",
            "created_at",
        )

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["id"] = str(instance.id)
        data["conversation_id"] = str(instance.conversation_id)
        if instance.client_msg_id is not None:
            data["client_msg_id"] = str(instance.client_msg_id)
        if instance.sender_device_id is not None:
            data["sender_device_id"] = str(instance.sender_device_id)
        if instance.deleted_for_everyone_at is not None:
            data["content"] = "This message was deleted."
            data["encrypted_payload"] = {}
            data["attachments"] = []
        return data

    def get_is_deleted(self, obj):
        return obj.deleted_for_everyone_at is not None

    def get_is_pinned(self, obj):
        pinned_ids = self.context.get("pinned_message_ids")
        if pinned_ids is not None:
            return obj.id in pinned_ids
        return obj.pin_entries.exists()

    def get_sender(self, obj):
        if not obj.sender:
            return None
        return {
            "id": obj.sender.id,
            "username": obj.sender.username,
            "first_name": obj.sender.first_name,
            "last_name": obj.sender.last_name,
        }

    def get_reply_to(self, obj):
        if not obj.reply_to:
            return None
        parent = obj.reply_to
        fallback_labels = {
            Message.MessageType.IMAGE: "Photo",
            Message.MessageType.VIDEO: "Video",
            Message.MessageType.DOCUMENT: "Document",
            Message.MessageType.VOICE: "Voice note",
        }
        preview = (
            "This message was deleted."
            if parent.deleted_for_everyone_at
            else ("Encrypted message" if parent.is_encrypted else (parent.content or fallback_labels.get(parent.message_type, "")))
        )
        return {
            "id": str(parent.id),
            "sender_id": parent.sender_id,
            "sender_username": parent.sender.username if parent.sender else None,
            "message_type": parent.message_type,
            "is_encrypted": parent.is_encrypted,
            "content": preview,
            "is_deleted": parent.deleted_for_everyone_at is not None,
        }

    def get_delivery_status(self, obj):
        receipts = list(obj.receipts.all())
        if not receipts:
            return "sent"
        if all(r.read_at is not None for r in receipts):
            return "read"
        if any(r.delivered_at is not None for r in receipts):
            return "delivered"
        return "sent"


class SendTextMessageSerializer(serializers.Serializer):
    content = serializers.CharField(max_length=5000, trim_whitespace=False, required=False, allow_blank=True, default="")
    is_encrypted = serializers.BooleanField(required=False, default=False)
    encryption_version = serializers.IntegerField(required=False, default=0, min_value=0, max_value=10)
    sender_device_id = serializers.UUIDField(required=False, allow_null=True)
    encrypted_payload = serializers.JSONField(required=False, default=dict)
    reply_to_id = serializers.UUIDField(required=False, allow_null=True)
    client_msg_id = serializers.UUIDField(required=False, allow_null=True)



class EditMessageSerializer(serializers.Serializer):
    content = serializers.CharField(max_length=5000, trim_whitespace=False)


class MarkReadSerializer(serializers.Serializer):
    up_to_message_id = serializers.UUIDField(required=False, allow_null=True)


class MessageReactionInputSerializer(serializers.Serializer):
    emoji = serializers.CharField(max_length=32)


class ForwardMessageSerializer(serializers.Serializer):
    conversation_ids = serializers.ListField(
        child=serializers.UUIDField(),
        min_length=1,
        max_length=20,
    )


class PinMessageSerializer(serializers.Serializer):
    message_id = serializers.UUIDField()


class PinnedMessageSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    message = MessageSerializer(read_only=True)
    pinned_by = serializers.SerializerMethodField()

    class Meta:
        model = PinnedMessage
        fields = ("id", "conversation_id", "message", "pinned_by", "pinned_at")

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["conversation_id"] = str(instance.conversation_id)
        return data

    def get_pinned_by(self, obj):
        if not obj.pinned_by:
            return None
        return {
            "id": obj.pinned_by.id,
            "username": obj.pinned_by.username,
            "first_name": obj.pinned_by.first_name,
            "last_name": obj.pinned_by.last_name,
        }


class MediaGalleryItemSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    message_id = serializers.CharField(source="message.id", read_only=True)
    conversation_id = serializers.CharField(source="message.conversation_id", read_only=True)
    sender = serializers.SerializerMethodField()
    caption = serializers.CharField(source="message.content", read_only=True)
    file = serializers.SerializerMethodField()
    download_url = serializers.SerializerMethodField()

    class Meta:
        model = MessageAttachment
        fields = (
            "id",
            "message_id",
            "conversation_id",
            "attachment_type",
            "file",
            "download_url",
            "file_name",
            "file_size",
            "mime_type",
            "width",
            "height",
            "duration_seconds",
            "waveform",
            "caption",
            "sender",
            "created_at",
        )

    def get_sender(self, obj):
        sender = obj.message.sender if obj.message else None
        if not sender:
            return None
        return {
            "id": sender.id,
            "username": sender.username,
            "first_name": sender.first_name,
            "last_name": sender.last_name,
        }

    def get_file(self, obj):
        if not obj.file:
            return None
        request = self.context.get("request")
        url = obj.file.url
        return request.build_absolute_uri(url) if request else url

    def get_download_url(self, obj):
        path = f"/api/messages/attachments/{obj.id}/download/"
        request = self.context.get("request")
        return request.build_absolute_uri(path) if request else path
