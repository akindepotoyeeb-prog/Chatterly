
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from rest_framework import serializers
from .discovery import MAX_DISCOVERY_ITEMS
from .models import UserPrivacySettings

import re

User = get_user_model()
class RegisterSerializer(serializers.ModelSerializer):
    password = serializers.CharField(
        write_only=True,
        validators=[validate_password],
        trim_whitespace=False,
    )

    confirm_password = serializers.CharField(
        write_only=True,
        trim_whitespace=False,
    )

    first_name = serializers.CharField(required=True)
    last_name = serializers.CharField(required=True)

    class Meta:
        model = User
        fields = [
            "first_name",
            "last_name",
            "username",
            "email",
            "password",
            "confirm_password",
        ]

    def validate_first_name(self, value):
        value = value.strip()

        if not value:
            raise serializers.ValidationError(
                "First name is required."
            )

        return value

    def validate_last_name(self, value):
        value = value.strip()

        if not value:
            raise serializers.ValidationError(
                "Last name is required."
            )

        return value

    def validate_username(self, value):
        value = value.strip()

        if not value:
            raise serializers.ValidationError(
                "Username is required."
            )

        if User.objects.filter(username__iexact=value).exists():
            raise serializers.ValidationError(
                "This username is already taken."
            )

        return value

    def validate_email(self, value):
        value = User.objects.normalize_email(value).strip().lower()

        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError(
                "An account with this email already exists."
            )

        return value

    def validate(self, attrs):
        if attrs["password"] != attrs["confirm_password"]:
            raise serializers.ValidationError({
                "confirm_password": "The passwords do not match."
            })

        return attrs

    def create(self, validated_data):
        validated_data.pop("confirm_password")
        return User.objects.create_user(**validated_data)


        return attrs

    def create(self, validated_data):
        validated_data.pop("confirm_password")

        # An omitted or empty phone number is stored as NULL.
        validated_data["phone_number"] = (
            validated_data.get("phone_number") or None
        )

        return User.objects.create_user(**validated_data)


class UserProfileSerializer(serializers.ModelSerializer):
    profile_picture = serializers.ImageField(required=False, allow_null=True)

    class Meta:
        model = User
        fields = [
            "id",
            "first_name",
            "last_name",
            "username",
            "email",
            "phone_number",
            "email_verified",
            "phone_verified",
            "about",
            "bio",
            "profile_picture",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "email",
            "phone_number",
            "email_verified",
            "phone_verified",
            "created_at",
            "updated_at",
        ]

    def validate_username(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Username cannot be empty.")

        user = self.instance
        if User.objects.filter(username__iexact=value).exclude(pk=user.pk).exists():
            raise serializers.ValidationError("This username is already taken.")

        return value

    def validate_first_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("First name cannot be empty.")
        return value

    def validate_last_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Last name cannot be empty.")
        return value



class ChangeEmailSerializer(serializers.Serializer):
    new_email = serializers.EmailField()

    def validate_new_email(self, value):
        value = User.objects.normalize_email(value).strip().lower()

        if not value:
            raise serializers.ValidationError("Email is required.")

        request = self.context.get("request")
        if request and request.user.is_authenticated:
            if request.user.email.lower() == value and request.user.email_verified:
                raise serializers.ValidationError(
                    "This email address is already linked to your account."
                )

        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError(
                "An account with this email already exists."
            )

        return value


class ChangePhoneSerializer(serializers.Serializer):
    new_phone_number = serializers.CharField(max_length=20)

    def validate_new_phone_number(self, value):
        cleaned = re.sub(r"[\s\-()]+", "", value.strip())

        if not cleaned:
            raise serializers.ValidationError("Phone number is required.")

        # Normalize Nigerian local format (e.g. 08012345678 -> +2348012345678)
        if re.fullmatch(r"0[789][01]\d{8}", cleaned):
            cleaned = f"+234{cleaned[1:]}"
        elif re.fullmatch(r"234[789][01]\d{8}", cleaned):
            cleaned = f"+{cleaned}"

        if not re.fullmatch(r"^\+[1-9]\d{7,14}$", cleaned):
            raise serializers.ValidationError(
                "Enter a valid phone number in international format (e.g. +2348012345678)."
            )

        request = self.context.get("request")
        if request and request.user.is_authenticated:
            if request.user.phone_number == cleaned and request.user.phone_verified:
                raise serializers.ValidationError(
                    "This phone number is already verified on your account."
                )

        if User.objects.filter(phone_number=cleaned).exists():
            raise serializers.ValidationError(
                "An account with this phone number already exists."
            )

        return cleaned

class ContactChangeConfirmSerializer(serializers.Serializer):
    channel = serializers.ChoiceField(
        choices=["email", "sms"]
    )

    code = serializers.RegexField(
        regex=r"^\d{6}$",
        error_messages={
            "invalid": "Enter the six-digit verification code."
        },
    )

class ChangePasswordSerializer(serializers.Serializer):
    current_password = serializers.CharField(
        write_only=True,
        trim_whitespace=False,
    )

    new_password = serializers.CharField(
        write_only=True,
        trim_whitespace=False,
    )

    confirm_password = serializers.CharField(
        write_only=True,
        trim_whitespace=False,
    )

    def validate(self, attrs):
        user = self.context["request"].user

        if not user.check_password(attrs["current_password"]):
            raise serializers.ValidationError({
                "current_password": "Your current password is incorrect."
            })

        if attrs["new_password"] != attrs["confirm_password"]:
            raise serializers.ValidationError({
                "confirm_password": "The passwords do not match."
            })

        try:
            validate_password(attrs["new_password"], user=user)

        except Exception as exc:
            from django.core.exceptions import ValidationError

            if isinstance(exc, ValidationError):
                raise serializers.ValidationError({
                    "new_password": list(exc.messages)
                })

            raise

        return attrs

class PasswordResetRequestSerializer(serializers.Serializer):
    email = serializers.EmailField()

    def validate_email(self, value):
        return User.objects.normalize_email(value).strip().lower()


class PasswordResetConfirmSerializer(serializers.Serializer):
    email = serializers.EmailField()

    code = serializers.RegexField(
        regex=r"^\d{6}$",
        error_messages={
            "invalid": "Enter the six-digit verification code sent to you."
        },
    )

    new_password = serializers.CharField(
        write_only=True,
        trim_whitespace=False,
    )

    confirm_password = serializers.CharField(
        write_only=True,
        trim_whitespace=False,
    )

    def validate_email(self, value):
        return User.objects.normalize_email(value).strip().lower()

    def validate(self, attrs):
        if attrs["new_password"] != attrs["confirm_password"]:
            raise serializers.ValidationError({
                "confirm_password": "The passwords do not match."
            })

        return attrs


class UserPrivacySettingsSerializer(serializers.ModelSerializer):
    class Meta:
        model = UserPrivacySettings
        fields = [
            "email_visibility",
            "phone_visibility",
            "profile_photo_visibility",
            "about_visibility",
            "online_status_visibility",
            "last_seen_visibility",
            "allow_email_discovery",
            "allow_phone_discovery",
            "allow_friend_requests",
            "who_can_message",
            "who_can_call",
            "who_can_add_to_groups",
            "read_receipts_enabled",
            "typing_indicators_enabled",
            "updated_at",
        ]
        read_only_fields = ["updated_at"]


class ContactDiscoveryRequestSerializer(serializers.Serializer):
    phone_numbers = serializers.ListField(
        child=serializers.CharField(max_length=32),
        required=False,
        default=list,
        max_length=MAX_DISCOVERY_ITEMS,
    )
    emails = serializers.ListField(
        child=serializers.EmailField(max_length=254),
        required=False,
        default=list,
        max_length=MAX_DISCOVERY_ITEMS,
    )

    def validate(self, attrs):
        phones = attrs.get("phone_numbers") or []
        emails = attrs.get("emails") or []
        if not phones and not emails:
            raise serializers.ValidationError(
                "Provide at least one phone number or email address to discover contacts."
            )
        if len(phones) + len(emails) > MAX_DISCOVERY_ITEMS:
            raise serializers.ValidationError(
                f"You can check at most {MAX_DISCOVERY_ITEMS} contacts per request."
            )
        return attrs