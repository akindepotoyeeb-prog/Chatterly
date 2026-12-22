from rest_framework import serializers

from accounts.privacy import is_user_effectively_online, can_view_field, get_or_create_privacy_settings
from friends.services import are_friends, is_blocked_between
from .models import Conversation, ConversationParticipant


ALLOWED_DISAPPEARING_SECONDS = {None, 300, 3600, 86400, 604800, 2592000}

class ConversationParticipantSerializer(serializers.ModelSerializer):
    user_id = serializers.IntegerField(source="user.id", read_only=True)
    username = serializers.CharField(source="user.username", read_only=True)
    first_name = serializers.CharField(source="user.first_name", read_only=True)
    last_name = serializers.CharField(source="user.last_name", read_only=True)
    profile_picture = serializers.SerializerMethodField()
    is_online = serializers.SerializerMethodField()
    last_seen_at = serializers.SerializerMethodField()

    class Meta:
        model = ConversationParticipant
        fields = (
            "user_id",
            "username",
            "first_name",
            "last_name",
            "profile_picture",
            "role",
            "is_active",
            "joined_at",
            "last_read_message_id",
            "last_read_at",
            "is_online",
            "last_seen_at",
        )


    def _visibility_flags(self, target_user):
        request = self.context.get("request")
        viewer = getattr(request, "user", None)
        if not viewer or viewer.id == target_user.id:
            return True, True, True
        if is_blocked_between(viewer.id, target_user.id):
            return False, False, False
        is_friend = are_friends(viewer.id, target_user.id)
        privacy = get_or_create_privacy_settings(target_user)
        return (
            can_view_field(privacy.profile_photo_visibility, False, is_friend),
            can_view_field(privacy.online_status_visibility, False, is_friend),
            can_view_field(privacy.last_seen_visibility, False, is_friend),
        )

    def get_profile_picture(self, obj):
        show_photo, _, _ = self._visibility_flags(obj.user)
        if not show_photo or not obj.user.profile_picture:
            return None
        request = self.context.get("request")
        url = obj.user.profile_picture.url
        return request.build_absolute_uri(url) if request else url

    def get_is_online(self, obj):
        _, show_online, _ = self._visibility_flags(obj.user)
        if not show_online:
            return None
        return is_user_effectively_online(obj.user)

    def get_last_seen_at(self, obj):
        _, _, show_last_seen = self._visibility_flags(obj.user)
        if not show_last_seen or not obj.user.last_seen_at:
            return None
        return obj.user.last_seen_at.isoformat()


class ConversationSerializer(serializers.ModelSerializer):
    participants = serializers.SerializerMethodField()
    avatar = serializers.SerializerMethodField()
    my_role = serializers.SerializerMethodField()
    is_muted = serializers.SerializerMethodField()
    is_archived = serializers.SerializerMethodField()
    archived_at = serializers.SerializerMethodField()
    pinned_count = serializers.SerializerMethodField()


    unread_count = serializers.SerializerMethodField()
    last_message = serializers.SerializerMethodField()

    class Meta:
        model = Conversation
        fields = (
            "id",
            "type",
            "title",
            "description",
            "avatar",
            "created_by_id",
            "my_role",
            "is_muted",
            "is_archived",
            "archived_at",
            "pinned_count",
            "disappearing_seconds",
            "encryption_epoch",
            "unread_count",
            "last_message",
            "last_message_at",
            "created_at",
            "updated_at",
            "participants",
        )


    def get_avatar(self, obj):
        if not obj.avatar:
            return None
        request = self.context.get("request")
        url = obj.avatar.url
        return request.build_absolute_uri(url) if request else url

    def _my_membership(self, obj):
        request = self.context.get("request")
        viewer = getattr(request, "user", None)
        if not viewer:
            return None
        for p in obj.participants.all():
            if p.user_id == viewer.id and p.is_active:
                return p
        return None

    def get_my_role(self, obj):
        membership = self._my_membership(obj)
        return membership.role if membership else None

    def get_is_muted(self, obj):
        membership = self._my_membership(obj)
        return membership.is_muted if membership else False

    def get_unread_count(self, obj):
        unread_map = self.context.get("unread_counts") or {}
        return unread_map.get(obj.id, 0)

    def get_last_message(self, obj):
        last_msg_map = self.context.get("last_messages") or {}
        msg = last_msg_map.get(obj.id)
        if not msg:
            return None
        return {
            "id": str(msg.id),
            "sender_id": msg.sender_id,
            "sender_username": msg.sender.username if msg.sender else None,
            "message_type": msg.message_type,
            "content": "This message was deleted." if msg.deleted_for_everyone_at else msg.content,
            "is_deleted": bool(msg.deleted_for_everyone_at),
            "created_at": msg.created_at.isoformat(),
        }

    def get_participants(self, obj):
        active_participants = [p for p in obj.participants.all() if p.is_active]
        return ConversationParticipantSerializer(
            active_participants,
            many=True,
            context=self.context,
        ).data

    def get_is_archived(self, obj):
        membership = self._my_membership(obj)
        return membership.is_archived if membership else False

    def get_archived_at(self, obj):
        membership = self._my_membership(obj)
        return membership.archived_at.isoformat() if (membership and membership.archived_at) else None

    def get_pinned_count(self, obj):
        pin_map = self.context.get("pinned_counts") or {}
        return pin_map.get(obj.id, 0)



class DirectConversationCreateSerializer(serializers.Serializer):
    user_id = serializers.IntegerField(min_value=1)


class GroupConversationCreateSerializer(serializers.Serializer):
    title = serializers.CharField(max_length=120)
    description = serializers.CharField(required=False, allow_blank=True, default="")
    avatar = serializers.ImageField(required=False, allow_null=True)
    member_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        min_length=1,
        max_length=100,
    )


class GroupConversationUpdateSerializer(serializers.Serializer):
    title = serializers.CharField(max_length=120, required=False)
    description = serializers.CharField(required=False, allow_blank=True)
    avatar = serializers.ImageField(required=False, allow_null=True)


class AddGroupMembersSerializer(serializers.Serializer):
    user_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        min_length=1,
        max_length=50,
    )


class ChangeMemberRoleSerializer(serializers.Serializer):
    role = serializers.ChoiceField(choices=["admin", "member"])


class MuteConversationSerializer(serializers.Serializer):
    is_muted = serializers.BooleanField()


class ArchiveConversationSerializer(serializers.Serializer):
    is_archived = serializers.BooleanField()


class DisappearingSettingsSerializer(serializers.Serializer):
    disappearing_seconds = serializers.IntegerField(
        required=True,
        allow_null=True,
        min_value=60,
        max_value=31536000,
    )

    def validate_disappearing_seconds(self, value):
        if value not in ALLOWED_DISAPPEARING_SECONDS:
            raise serializers.ValidationError(
                "Choose off (null), 5m (300), 1h (3600), 24h (86400), 7d (604800), or 30d (2592000)."
            )
        return value