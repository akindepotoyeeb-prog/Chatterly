from collections import Counter
from rest_framework import serializers

from accounts.privacy import can_view_field, get_or_create_privacy_settings
from friends.services import are_friends
from .models import Status, StatusAudienceUser, StatusMute, StatusView

# from .models import StatusMute, StatusView

class StatusOwnerSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    username = serializers.CharField()
    first_name = serializers.CharField()
    last_name = serializers.CharField()
    profile_picture = serializers.SerializerMethodField()

    def get_profile_picture(self, user):
        if not user.profile_picture:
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


class StatusSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    owner = StatusOwnerSerializer(read_only=True)
    media_url = serializers.SerializerMethodField()
    is_own = serializers.SerializerMethodField()
    has_viewed = serializers.SerializerMethodField()
    views_count = serializers.SerializerMethodField()
    my_reaction = serializers.SerializerMethodField()
    reaction_summary = serializers.SerializerMethodField()
    audience = serializers.SerializerMethodField()

    class Meta:
        model = Status
        fields = (
            "id",
            "owner",
            "is_own",
            "status_type",
            "text_content",
            "background_color",
            "font_style",
            "media_url",
            "media_metadata",
            "privacy_type",
            "audience",
            "has_viewed",
            "views_count",
            "my_reaction",
            "reaction_summary",
            "created_at",
            "expires_at",
        )

    def _viewer(self):
        request = self.context.get("request")
        return getattr(request, "user", None)

    def get_is_own(self, obj):
        viewer = self._viewer()
        return bool(viewer and viewer.id == obj.owner_id)

    def get_media_url(self, obj):
        if not obj.media_file:
            return None
        request = self.context.get("request")
        url = obj.media_file.url
        return request.build_absolute_uri(url) if request else url

    def get_has_viewed(self, obj):
        if self.get_is_own(obj):
            return True
        return bool(getattr(obj, "viewer_has_viewed", False))

    def get_views_count(self, obj):
        # Strictly private to the status owner
        if not self.get_is_own(obj):
            return None
        return int(getattr(obj, "views_count", 0))

    def get_my_reaction(self, obj):
        viewer = self._viewer()
        if not viewer:
            return None
        for r in obj.reactions.all():
            if r.user_id == viewer.id:
                return r.emoji
        return None

    def get_reaction_summary(self, obj):
        counts = Counter(r.emoji for r in obj.reactions.all())
        return [{"emoji": emoji, "count": count} for emoji, count in counts.most_common()]

    def get_audience(self, obj):
        # Strictly private to the status owner
        if not self.get_is_own(obj):
            return None
        excluded = []
        included = []
        for entry in obj.audience_entries.all():
            user_data = {
                "id": entry.user.id,
                "username": entry.user.username,
                "first_name": entry.user.first_name,
                "last_name": entry.user.last_name,
            }
            if entry.relation_type == StatusAudienceUser.RelationType.EXCLUDE:
                excluded.append(user_data)
            else:
                included.append(user_data)
        return {
            "privacy_type": obj.privacy_type,
            "excluded_users": excluded,
            "included_users": included,
        }


class StatusCreateSerializer(serializers.Serializer):
    status_type = serializers.ChoiceField(
        choices=Status.StatusType.choices,
        default=Status.StatusType.TEXT,
    )
    text_content = serializers.CharField(
        required=False,
        allow_blank=True,
        default="",
        max_length=700,
    )
    background_color = serializers.CharField(
        required=False,
        allow_blank=True,
        default="#0f172a",
        max_length=20,
    )
    font_style = serializers.CharField(
        required=False,
        allow_blank=True,
        default="sans",
        max_length=32,
    )
    media_file = serializers.FileField(required=False, allow_null=True)
    privacy_type = serializers.ChoiceField(
        choices=Status.PrivacyType.choices,
        required=False,
        default=Status.PrivacyType.MY_FRIENDS,
    )
    excluded_user_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        required=False,
        default=list,
    )
    included_user_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        required=False,
        default=list,
    )


class StatusAudienceUpdateSerializer(serializers.Serializer):
    privacy_type = serializers.ChoiceField(choices=Status.PrivacyType.choices)
    excluded_user_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        required=False,
        default=list,
    )
    included_user_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        required=False,
        default=list,
    )


class StatusViewerSerializer(serializers.ModelSerializer):
    viewer = StatusOwnerSerializer(read_only=True)

    class Meta:
        model = StatusView
        fields = ("viewer", "viewed_at")


class StatusReactionInputSerializer(serializers.Serializer):
    emoji = serializers.CharField(max_length=32)


class StatusReplySerializer(serializers.Serializer):
    content = serializers.CharField(max_length=2000, trim_whitespace=False)
    client_msg_id = serializers.UUIDField(required=False, allow_null=True)


class MutedStatusUserSerializer(serializers.ModelSerializer):
    user = StatusOwnerSerializer(source="muted_user", read_only=True)

    class Meta:
        model = StatusMute
        fields = ("id", "user", "created_at")