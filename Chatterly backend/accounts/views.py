import os
import logging
from django.utils import timezone
from rest_framework import generics, status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from .tasks import send_verification_code_task



from .serializers import (
    RegisterSerializer, 
    ChangeEmailSerializer, 
    ChangePhoneSerializer, 
    ContactChangeConfirmSerializer, 
    ChangePasswordSerializer, 
    PasswordResetConfirmSerializer, 
    PasswordResetRequestSerializer,
    UserProfileSerializer,
)

from .authentication import (
    VerificationToken,
    VerificationJWTAuthentication,
)

from .verification import (
    create_verification_code,
    deliver_verification_code,
    verify_code,
)

# phase2
from django.contrib.auth import authenticate, get_user_model, login, logout, update_session_auth_hash
from django.contrib.auth.password_validation import validate_password
from django.db.models import Q
from rest_framework.views import APIView

from .models import VerificationCode


from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.exceptions import TokenError, InvalidToken

# Privacy, public & contactDiscovery
from django.shortcuts import get_object_or_404
from .discovery import discover_contacts_for_user
from .privacy import build_public_profile_payload, get_or_create_privacy_settings
from .serializers import (
    ContactDiscoveryRequestSerializer,
    UserPrivacySettingsSerializer,
)

# WebSocket import
from .ws_auth import issue_ws_ticket

# security
from security.models import SecurityEvent, TwoFactorConfig
from security.services import (
    extract_client_meta,
    record_security_event,
    record_user_session,
    revoke_other_sessions,
    verify_user_2fa_challenge,
)

# New

# from rest_framework.decorators import api_view, permission_classes

logger = logging.getLogger(__name__)

User = get_user_model()

# Create your views here.
class RegisterView(generics.CreateAPIView):
    serializer_class = RegisterSerializer
    permission_classes = [AllowAny]
    authentication_classes = []

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        user = serializer.save()
        if os.getenv("AUTO_VERIFY_EMAIL", "False").strip().lower() == "true":
            user.email_verified = True
            user.save(update_fields=["email_verified"])

        verification_token = VerificationToken.for_user(user)
        email_queued = True

        code = create_verification_code(
            user=user,
            purpose=VerificationCode.Purpose.VERIFY_EMAIL,
            channel=VerificationCode.Channel.EMAIL,
            destination=user.email,
        )

        try:
            send_verification_code_task.delay(
                channel=VerificationCode.Channel.EMAIL,
                destination=user.email,
                code=code,
                purpose=VerificationCode.Purpose.VERIFY_EMAIL,
            )
        except Exception:
            email_queued = False
            logger.exception("Failed to queue initial email verification code.")
            VerificationCode.objects.filter(
                user=user,
                purpose=VerificationCode.Purpose.VERIFY_EMAIL,
                channel=VerificationCode.Channel.EMAIL,
                consumed_at__isnull=True,
            ).update(consumed_at=timezone.now())

        message = (
            "Account created successfully. "
            "A verification code has been sent to your email address."
            if email_queued
            else (
                "Account created successfully, but we could not send the "
                "verification email right now. Please request a new code."
            )
        )

        return Response(
            {
                "message": message,
                "verification_token": str(verification_token),
                "user": {
                    "id": user.pk,
                    "first_name": user.first_name,
                    "last_name": user.last_name,
                    "username": user.username,
                    "email": user.email,
                    "phone_number": user.phone_number,
                    "email_verified": user.email_verified,
                    "phone_verified": user.phone_verified,
                },
            },
            status=status.HTTP_201_CREATED,
        )


class VerificationRequestView(APIView):
    authentication_classes = [VerificationJWTAuthentication]
    permission_classes = [IsAuthenticated]

    def post(self, request):
        channel = str(request.data.get("channel", "")).strip().lower()

        if channel == VerificationCode.Channel.EMAIL:
            if request.user.email_verified:
                return Response(
                    {"error": "Your email address is already verified."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            destination = request.user.email
            purpose = VerificationCode.Purpose.VERIFY_EMAIL
        elif channel == VerificationCode.Channel.SMS:
            if not request.user.phone_number:
                return Response(
                    {"error": "No phone number is associated with this account."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if request.user.phone_verified:
                return Response(
                    {"error": "Your phone number is already verified."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            destination = request.user.phone_number
            purpose = VerificationCode.Purpose.VERIFY_PHONE
        else:
            return Response(
                {"error": "Channel must be email or sms."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        code = create_verification_code(
            user=request.user,
            purpose=purpose,
            channel=channel,
            destination=destination,
        )

        try:
            send_verification_code_task.delay(
                channel=channel,
                destination=destination,
                code=code,
                purpose=purpose,
            )
        except Exception:
            logger.exception("Failed to queue verification code delivery.")

            VerificationCode.objects.filter(
                user=request.user,
                purpose=purpose,
                channel=channel,
                consumed_at__isnull=True,
            ).update(consumed_at=timezone.now())

            return Response(
                {"error": "Could not deliver the verification code."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        return Response(
            {
                "message": "Verification code delivery has been queued.",
                "channel": channel,
            },
            status=status.HTTP_200_OK,
        )


class VerifyContactView(APIView):
    authentication_classes = [VerificationJWTAuthentication]
    permission_classes = [IsAuthenticated]

    def post(self, request):
        channel = str(request.data.get("channel", "")).strip().lower()
        code = str(request.data.get("code", "")).strip()

        if channel == VerificationCode.Channel.EMAIL:
            if request.user.email_verified:
                return Response(
                    {"error": "Your email address is already verified."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            purpose = VerificationCode.Purpose.VERIFY_EMAIL
        elif channel == VerificationCode.Channel.SMS:
            if not request.user.phone_number:
                return Response(
                    {"error": "No phone number is associated with this account."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if request.user.phone_verified:
                return Response(
                    {"error": "Your phone number is already verified."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            purpose = VerificationCode.Purpose.VERIFY_PHONE
        else:
            return Response(
                {"error": "Channel must be email or sms."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if len(code) != 6 or not code.isdigit():
            return Response(
                {"error": "Enter the six-digit verification code."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        verification, error = verify_code(
            user=request.user,
            purpose=purpose,
            channel=channel,
            code=code,
        )

        if error or verification is None:
            return Response(
                {"error": error or "Invalid verification code."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if channel == VerificationCode.Channel.EMAIL:
            request.user.email_verified = True
            request.user.save(update_fields=["email_verified", "updated_at"])
        else:
            request.user.phone_verified = True
            request.user.save(update_fields=["phone_verified", "updated_at"])

        return Response(
            {"message": "Contact verified successfully."},
            status=status.HTTP_200_OK,
        )


class LoginView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_scope = "auth_login"

    def post(self, request):
        identifier = str(request.data.get("identifier", "")).strip()
        password = request.data.get("password", "")
        totp_code = str(request.data.get("totp_code", "")).strip()
        recovery_code = str(request.data.get("recovery_code", "")).strip()

        if not identifier or not password:
            return Response(
                {"error": "Email or username and password are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        user = User.objects.filter(
            Q(email__iexact=identifier) | Q(username__iexact=identifier)
        ).first()

        authenticated_user = None
        if user:
            authenticated_user = authenticate(
                request,
                username=user.username,
                password=password,
            )

        if authenticated_user is None:
            if user and user.is_active:
                meta = extract_client_meta(request)
                record_security_event(
                    user=user,
                    event_type=SecurityEvent.EventType.SUSPICIOUS_LOGIN,
                    device_name=meta["device_name"],
                    ip_address=meta["ip_address"],
                    notify=False,
                )
            return Response(
                {"error": "Invalid login details."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not authenticated_user.email_verified:
            return Response(
                {"error": "Verify your email address before logging in."},
                status=status.HTTP_403_FORBIDDEN,
            )

        has_2fa = TwoFactorConfig.objects.filter(
            user=authenticated_user,
            is_enabled=True,
        ).exists()
        if has_2fa:
            if not totp_code and not recovery_code:
                return Response(
                    {
                        "requires_2fa": True,
                        "detail": "Enter your 6-digit authenticator code or a recovery code.",
                    },
                    status=status.HTTP_202_ACCEPTED,
                )
            if not verify_user_2fa_challenge(
                authenticated_user,
                totp_code=totp_code,
                recovery_code=recovery_code,
            ):
                return Response(
                    {"error": "Invalid two-step verification code."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        refresh = RefreshToken.for_user(authenticated_user)
        session = record_user_session(
            authenticated_user,
            str(refresh.get("jti")),
            request=request,
        )
        record_security_event(
            user=authenticated_user,
            event_type=SecurityEvent.EventType.NEW_LOGIN,
            device_name=session.device_name,
            ip_address=session.ip_address,
            notify=True,
            notify_title="New login to your Chatterly account",
            notify_body=f"Signed in from {session.device_name}.",
        )

        return Response(
            {
                "message": "Login successful.",
                "access": str(refresh.access_token),
                "refresh": str(refresh),
                "session_id": str(session.id),
                "user": {
                    "id": authenticated_user.id,
                    "username": authenticated_user.username,
                    "email": authenticated_user.email,
                    "phone_number": authenticated_user.phone_number,
                    "first_name": authenticated_user.first_name,
                    "last_name": authenticated_user.last_name,
                    "email_verified": authenticated_user.email_verified,
                    "phone_verified": authenticated_user.phone_verified,
                },
            },
            status=status.HTTP_200_OK,
        )


    
class LogoutView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        refresh_token = request.data.get("refresh")

        if not refresh_token:
            return Response(
                {"detail": "Refresh token is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            token = RefreshToken(refresh_token)
            if str(token.get("user_id")) != str(request.user.id):
                return Response(
                    {"detail": "This refresh token does not belong to the current user."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            token.blacklist()
        except TokenError:
            return Response(
                {"detail": "The refresh token is invalid or expired."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        return Response(
            {"message": "Logout successful."},
            status=status.HTTP_200_OK,
        )


class CurrentUserView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        serializer = UserProfileSerializer(
            request.user,
            context={"request": request},
        )
        return Response(serializer.data, status=status.HTTP_200_OK)

    def patch(self, request):
        serializer = UserProfileSerializer(
            request.user,
            data=request.data,
            partial=True,
            context={"request": request},
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data, status=status.HTTP_200_OK)



class ChangeEmailRequestView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = ChangeEmailSerializer(
            data=request.data,
            context={"request": request},
        )
        serializer.is_valid(raise_exception=True)

        new_email = serializer.validated_data["new_email"]

        code = create_verification_code(
            user=request.user,
            purpose=VerificationCode.Purpose.CHANGE_EMAIL,
            channel=VerificationCode.Channel.EMAIL,
            destination=new_email,
            target_value=new_email,
        )

        try:
            send_verification_code_task.delay(
                channel=VerificationCode.Channel.EMAIL,
                destination=new_email,
                code=code,
                purpose=VerificationCode.Purpose.CHANGE_EMAIL,
            )
        except Exception:
            logger.exception("Failed to send email_change verification code.")
            VerificationCode.objects.filter(
                user=request.user,
                purpose=VerificationCode.Purpose.CHANGE_EMAIL,
                channel=VerificationCode.Channel.EMAIL,
                target_value=new_email,
                consumed_at__isnull=True,
            ).update(consumed_at=timezone.now())

            return Response(
                {"detail": "Could not send the verification code. Please try again."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        return Response(
            {"detail": "A verification code has been sent to your new email address."},
            status=status.HTTP_200_OK,
        )


class ChangePhoneRequestView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = ChangePhoneSerializer(
            data=request.data,
            context={"request": request},
        )
        serializer.is_valid(raise_exception=True)

        new_phone = serializer.validated_data["new_phone_number"]

        code = create_verification_code(
            user=request.user,
            purpose=VerificationCode.Purpose.CHANGE_PHONE,
            channel=VerificationCode.Channel.SMS,
            destination=new_phone,
            target_value=new_phone,
        )

        try:
            send_verification_code_task.delay(
                channel=VerificationCode.Channel.SMS,
                purpose=VerificationCode.Purpose.CHANGE_PHONE,
                destination=new_phone,
                code=code,
            )
        except Exception:
            logger.exception("Failed to send phone-change verification code.")
            VerificationCode.objects.filter(
                user=request.user,
                purpose=VerificationCode.Purpose.CHANGE_PHONE,
                channel=VerificationCode.Channel.SMS,
                target_value=new_phone,
                consumed_at__isnull=True,
            ).update(consumed_at=timezone.now())

            return Response(
                {"detail": "Could not send the verification code. Please try again."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        return Response(
            {"detail": "A verification code has been sent to your new number."},
            status=status.HTTP_200_OK,
        )


class ConfirmContactChangeView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = ContactChangeConfirmSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        channel = serializer.validated_data["channel"]
        code = serializer.validated_data["code"]

        if channel == VerificationCode.Channel.EMAIL:
            purpose = VerificationCode.Purpose.CHANGE_EMAIL
            code_channel = VerificationCode.Channel.EMAIL
        elif channel == VerificationCode.Channel.SMS:
            purpose = VerificationCode.Purpose.CHANGE_PHONE
            code_channel = VerificationCode.Channel.SMS
        else:
            return Response(
                {"detail": "Channel must be Email or SMS. "},
                status=status.HTTP_400_BAD_REQUEST,
            )

        verification, error = verify_code(
            user=request.user,
            purpose=purpose,
            channel=code_channel,
            code=code,
        )

        if error or verification is None:
            return Response(
                {"detail": error or "Invalid verification code."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        new_value = verification.target_value.strip()

        if not new_value:
            return Response(
                {"detail": "The verification request is invalid. Request a new code. "},
                status=status.HTTP_400_BAD_REQUEST,
            )

        user = request.user

        if channel == VerificationCode.Channel.EMAIL:
            if User.objects.filter(email__iexact=new_value).exclude(pk=user.pk).exists():
                return Response(
                    {"detail": "That email address is already in use. "},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            user.email = new_value.lower()
            user.email_verified = True

        else:
            if User.objects.filter(phone_number=new_value).exclude(pk=user.pk).exists():
                return Response(
                    {"detail": "That phone number is already in use"},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            user.phone_number = new_value
            user.phone_verified = True

        user.save()

        meta = extract_client_meta(request)
        is_email = channel == VerificationCode.Channel.EMAIL
        record_security_event(
            user=user,
            event_type=(
                SecurityEvent.EventType.EMAIL_CHANGED
                if is_email
                else SecurityEvent.EventType.PHONE_CHANGED
            ),
            device_name=meta["device_name"],
            ip_address=meta["ip_address"],
            notify=True,
            notify_title=(
                "Email address updated" if is_email else "Phone number updated"
            ),
            notify_body=f"Updated to {new_value}.",
        )

        return Response({
            "detail": (
                "Email address updated successfully."
                if channel == VerificationCode.Channel.EMAIL
                else "Phone number updated successfully."
            )
        }, status=status.HTTP_200_OK)



class ChangePasswordView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = ChangePasswordSerializer(
            data=request.data,
            context={"request": request},
        )
        serializer.is_valid(raise_exception=True)

        user = request.user
        user.set_password(serializer.validated_data["new_password"])
        user.save(update_fields=["password"])
        meta = extract_client_meta(request)
        revoke_other_sessions(
            user,
            keep_session_id=request.data.get("session_id"),
            ip_address=meta["ip_address"],
        )
        record_security_event(
            user=user,
            event_type=SecurityEvent.EventType.PASSWORD_CHANGED,
            device_name=meta["device_name"],
            ip_address=meta["ip_address"],
            notify=True,
            notify_title="Your Chatterly password was changed",
            notify_body="Other active sessions were signed out automatically.",
        )


        # Keep this session authenticated and update its password hash.
        # Other sessions using the old password hash will be invalidated.
        update_session_auth_hash(request, user)

        return Response({
            "detail": "Password changed successfully."
        })


class PasswordResetRequestView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def post(self, request):
        serializer = PasswordResetRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        email = serializer.validated_data["email"]
        user = User.objects.filter(email__iexact=email, is_active=True).first()

        # Always return the same public response to prevent account enumeration.
        generic_response = {
            "detail": (
                "If an account matches that email address, a password-reset "
                "code has been sent."
            )
        }

        if user is None:
            return Response(generic_response, status=status.HTTP_200_OK)

        try:
            code = create_verification_code(
                user=user,
                purpose=VerificationCode.Purpose.PASSWORD_RESET,
                channel=VerificationCode.Channel.EMAIL,
                destination=user.email,
            )

            send_verification_code_task.delay(
                channel=VerificationCode.Channel.EMAIL,
                destination=user.email,
                code=code,
                purpose=VerificationCode.Purpose.PASSWORD_RESET,
            )
        except Exception:
            logger.exception("Failed to send password-reset verification code.")

            VerificationCode.objects.filter(
                user=user,
                purpose=VerificationCode.Purpose.PASSWORD_RESET,
                channel=VerificationCode.Channel.EMAIL,
                consumed_at__isnull=True,
            ).update(consumed_at=timezone.now())

        return Response(generic_response, status=status.HTTP_200_OK)


class PasswordResetConfirmView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def post(self, request):
        serializer = PasswordResetConfirmSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        email = serializer.validated_data["email"]
        code = serializer.validated_data["code"]
        new_password = serializer.validated_data["new_password"]

        user = User.objects.filter(email__iexact=email, is_active=True).first()

        # Use the same response for unknown accounts and invalid codes.
        invalid_response = Response(
            {"detail": "The verification code is invalid or expired."},
            status=status.HTTP_400_BAD_REQUEST,
        )

        if user is None:
            return invalid_response

        try:
            validate_password(new_password, user=user)
        except Exception as exc:
            from django.core.exceptions import ValidationError

            if isinstance(exc, ValidationError):
                return Response(
                    {"new_password": list(exc.messages)},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            raise

        verification, error = verify_code(
            user=user,
            purpose=VerificationCode.Purpose.PASSWORD_RESET,
            channel=VerificationCode.Channel.EMAIL,
            code=code,
        )

        if error or verification is None:
            return invalid_response

        user.set_password(new_password)
        user.save(update_fields=["password", "updated_at"])
        meta = extract_client_meta(request)
        revoke_other_sessions(
            user,
            keep_session_id=None,
            ip_address=meta["ip_address"],
        )
        record_security_event(
            user=user,
            event_type=SecurityEvent.EventType.PASSWORD_RESET,
            device_name=meta["device_name"],
            ip_address=meta["ip_address"],
            notify=True,
            notify_title="Your Chatterly password was changed",
            notify_body="Other active sessions were signed out automatically.",
        )


        return Response(
            {"detail": "Password reset successfully. You can now log in."},
            status=status.HTTP_200_OK,
        )

class PrivacySettingsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        privacy = get_or_create_privacy_settings(request.user)
        return Response(UserPrivacySettingsSerializer(privacy).data)

    def patch(self, request):
        privacy = get_or_create_privacy_settings(request.user)
        serializer = UserPrivacySettingsSerializer(
            privacy,
            data=request.data,
            partial=True,
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)


class PublicUserProfileView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, user_id: int):
        target_user = get_object_or_404(
            User.objects.select_related("privacy_settings"),
            id=user_id,
            is_active=True,
            email_verified=True,
        )
        payload = build_public_profile_payload(
            target_user=target_user,
            viewer=request.user,
            request=request,
        )
        return Response(payload)


class ContactDiscoveryView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = "contact_discovery"

    def post(self, request):
        serializer = ContactDiscoveryRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        matches = discover_contacts_for_user(
            viewer=request.user,
            phone_numbers=serializer.validated_data.get("phone_numbers", []),
            emails=serializer.validated_data.get("emails", []),
            request=request,
        )
        return Response({"results": matches, "count": len(matches)})

class WebSocketTicketView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        if not request.user.email_verified:
            return Response(
                {"detail": "Verify your email address before connecting."},
                status=status.HTTP_403_FORBIDDEN,
            )
        payload = issue_ws_ticket(request.user.id)
        return Response(payload, status=status.HTTP_201_CREATED)

