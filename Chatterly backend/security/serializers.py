from rest_framework import serializers
from .models import AbuseReport, CryptoDevice, SecurityEvent, UserSession


class PreKeyItemSerializer(serializers.Serializer):
    key_id = serializers.IntegerField(min_value=1)
    public_key = serializers.JSONField()


class SignedPreKeyInputSerializer(serializers.Serializer):
    key_id = serializers.IntegerField(min_value=1)
    public_key = serializers.JSONField()
    signature = serializers.CharField(allow_blank=True, default="")


class RegisterCryptoDeviceSerializer(serializers.Serializer):
    device_name = serializers.CharField(max_length=120, required=False, default="Web Browser")
    platform = serializers.CharField(max_length=64, required=False, allow_blank=True, default="")
    browser = serializers.CharField(max_length=64, required=False, allow_blank=True, default="")
    session_id = serializers.UUIDField(required=False, allow_null=True)
    identity_public_key = serializers.JSONField()
    signing_public_key = serializers.JSONField()
    signed_prekey = SignedPreKeyInputSerializer()
    one_time_prekeys = PreKeyItemSerializer(many=True, required=False, default=list)


class ReplenishPreKeysSerializer(serializers.Serializer):
    signed_prekey = SignedPreKeyInputSerializer(required=False)
    one_time_prekeys = PreKeyItemSerializer(many=True, required=False, default=list)


class CryptoDeviceSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    available_one_time_prekeys = serializers.SerializerMethodField()

    class Meta:
        model = CryptoDevice
        fields = (
            "id",
            "device_name",
            "platform",
            "browser",
            "fingerprint",
            "identity_public_key",
            "signing_public_key",
            "is_verified",
            "is_active",
            "available_one_time_prekeys",
            "revoked_at",
            "last_seen_at",
            "created_at",
        )

    def get_available_one_time_prekeys(self, obj):
        return obj.one_time_prekeys.filter(consumed_at__isnull=True).count()


class UserSessionSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    crypto_device_id = serializers.CharField(read_only=True)
    is_active = serializers.BooleanField(read_only=True)

    class Meta:
        model = UserSession
        fields = (
            "id",
            "crypto_device_id",
            "device_name",
            "platform",
            "browser",
            "ip_address",
            "last_active_at",
            "revoked_at",
            "is_active",
            "created_at",
        )


class SecurityEventSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)

    class Meta:
        model = SecurityEvent
        fields = (
            "id",
            "event_type",
            "device_name",
            "ip_address",
            "metadata",
            "created_at",
        )


class CreateAbuseReportSerializer(serializers.Serializer):
    reported_user_id = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    reported_message_id = serializers.UUIDField(required=False, allow_null=True)
    category = serializers.ChoiceField(choices=AbuseReport.Category.choices)
    description = serializers.CharField(max_length=1000, required=False, allow_blank=True, default="")


class AbuseReportSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True)
    reported_username = serializers.CharField(source="reported_user.username", read_only=True, default=None)

    class Meta:
        model = AbuseReport
        fields = (
            "id",
            "reported_user_id",
            "reported_username",
            "reported_message_id",
            "category",
            "description",
            "status",
            "reviewer_notes",
            "reviewed_at",
            "created_at",
        )