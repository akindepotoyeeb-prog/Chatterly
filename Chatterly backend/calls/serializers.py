from rest_framework import serializers
from accounts.privacy import can_view_field, get_or_create_privacy_settings
from friends.services import are_friends
from .models import CallParticipant, CallSession


class CallUserSummarySerializer(serializers.Serializer):
    id = serializers.IntegerField()
    username = serializers.CharField()
    first_name = serializers.CharField()
    last_name = serializers.CharField()
    profile_picture = serializers.SerializerMethodField()

    def get_profile_picture(self, user):
        if not user or not user.profile_picture:
            return None
        request = self.context.get("request")
        viewer = getattr(request, "user", None)
        if viewer and viewer.id != user.id:
            privacy = get_or_create_privacy_settings(user)
            is_friend = are_friends(viewer.id, user.id)
            if not can_view_field(privacy.profile_photo_visibility, False, is_friend):
                return None
        url = user.profile_picture.url
        return request.build_absolute_uri(url) if request else url


class CallParticipantSerializer(serializers.ModelSerializer):
    user = CallUserSummarySerializer(read_only=True)

    class Meta:
        model = CallParticipant
        fields = (
            "user",
            "role",
            "status",
            "joined_at",
            "left_at",
            "is_muted",
            "is_camera_on",
            "is_screen_sharing",
        )


class CallSessionSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    conversation_id = serializers.CharField(read_only=True)
    conversation_title = serializers.SerializerMethodField()
    initiator = CallUserSummarySerializer(read_only=True)
    participants = CallParticipantSerializer(many=True, read_only=True)
    duration_seconds = serializers.IntegerField(read_only=True)

    class Meta:
        model = CallSession
        fields = (
            "id",
            "conversation_id",
            "conversation_title",
            "initiator",
            "call_type",
            "call_scope",
            "status",
            "sfu_room_name",
            "started_at",
            "answered_at",
            "ended_at",
            "end_reason",
            "duration_seconds",
            "participants",
            "created_at",
        )

    def get_conversation_title(self, obj):
        conv = obj.conversation
        if not conv:
            return ""
        if conv.type == "group":
            return conv.title or "Group call"
        request = self.context.get("request")
        viewer = getattr(request, "user", None)
        for p in obj.participants.all():
            if not viewer or p.user_id != viewer.id:
                full = f"{p.user.first_name} {p.user.last_name}".strip()
                return full or p.user.username
        return "Direct call"


class InitiateCallSerializer(serializers.Serializer):
    conversation_id = serializers.UUIDField()
    call_type = serializers.ChoiceField(
        choices=CallSession.CallType.choices,
        default=CallSession.CallType.VOICE,
    )


class CallHistoryItemSerializer(serializers.ModelSerializer):
    call = CallSessionSerializer(source="call_session", read_only=True)
    direction = serializers.SerializerMethodField()
    my_status = serializers.CharField(source="status", read_only=True)

    class Meta:
        model = CallParticipant
        fields = (
            "id",
            "direction",
            "my_status",
            "joined_at",
            "left_at",
            "created_at",
            "call",
        )

    def get_direction(self, obj):
        request = self.context.get("request")
        viewer = getattr(request, "user", None)
        if viewer and obj.call_session.initiator_id == viewer.id:
            return "outgoing"
        return "incoming"