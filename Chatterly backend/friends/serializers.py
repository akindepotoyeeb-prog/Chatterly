from django.contrib.auth import get_user_model
from rest_framework import serializers

from .models import FriendRequest, UserBlock

User = get_user_model()


class FriendUserSummarySerializer(serializers.ModelSerializer):
    """Privacy-safe user summary for friend lists, requests, and blocks."""

    profile_picture = serializers.SerializerMethodField()
    about = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = (
            "id",
            "username",
            "first_name",
            "last_name",
            "profile_picture",
            "about",
        )

    def get_profile_picture(self, obj):
        privacy = getattr(obj, "privacy_settings", None)
        visibility = privacy.profile_photo_visibility if privacy else "everyone"
        is_friend = self.context.get("is_friend", False)
        if visibility == "nobody" or (visibility == "friends" and not is_friend):
            return None
        if not obj.profile_picture:
            return None
        request = self.context.get("request")
        url = obj.profile_picture.url
        return request.build_absolute_uri(url) if request else url

    def get_about(self, obj):
        privacy = getattr(obj, "privacy_settings", None)
        visibility = privacy.about_visibility if privacy else "everyone"
        is_friend = self.context.get("is_friend", False)
        if visibility == "nobody" or (visibility == "friends" and not is_friend):
            return ""
        return obj.about


class SendFriendRequestSerializer(serializers.Serializer):
    receiver_id = serializers.IntegerField(min_value=1)


class BlockUserSerializer(serializers.Serializer):
    user_id = serializers.IntegerField(min_value=1)


class FriendRequestSerializer(serializers.ModelSerializer):
    sender = serializers.SerializerMethodField()
    receiver = serializers.SerializerMethodField()

    class Meta:
        model = FriendRequest
        fields = (
            "id",
            "sender",
            "receiver",
            "status",
            "created_at",
            "updated_at",
            "responded_at",
        )

    def get_sender(self, obj):
        is_friend = obj.status == FriendRequest.Status.ACCEPTED
        ctx = {**self.context, "is_friend": is_friend}
        return FriendUserSummarySerializer(obj.sender, context=ctx).data

    def get_receiver(self, obj):
        is_friend = obj.status == FriendRequest.Status.ACCEPTED
        ctx = {**self.context, "is_friend": is_friend}
        return FriendUserSummarySerializer(obj.receiver, context=ctx).data


class UserBlockSerializer(serializers.ModelSerializer):
    blocked = serializers.SerializerMethodField()

    class Meta:
        model = UserBlock
        fields = ("id", "blocked", "created_at")

    def get_blocked(self, obj):
        ctx = {**self.context, "is_friend": False}
        return FriendUserSummarySerializer(obj.blocked, context=ctx).data
