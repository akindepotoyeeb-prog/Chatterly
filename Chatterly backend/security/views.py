from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import PermissionDenied
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAdminUser, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import AbuseReport, CryptoDevice, SecurityEvent, TwoFactorConfig, TwoFactorRecoveryCode, UserSession
from .serializers import (
    AbuseReportSerializer,
    CreateAbuseReportSerializer,
    CryptoDeviceSerializer,
    RegisterCryptoDeviceSerializer,
    ReplenishPreKeysSerializer,
    SecurityEventSerializer,
    UserSessionSerializer,
)
from .services import (
    confirm_enable_totp_2fa,
    disable_totp_2fa,
    extract_client_meta,
    get_user_key_bundles,
    regenerate_2fa_recovery_codes,
    register_crypto_device,
    replenish_device_prekeys,
    revoke_crypto_device,
    revoke_other_sessions,
    revoke_user_session,
    setup_totp_2fa,
    submit_abuse_report,
)


class SecurityPagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = "page_size"
    max_page_size = 100


class CryptoDeviceListCreateView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = "crypto_keys"

    def get(self, request):
        devices = CryptoDevice.objects.filter(user=request.user).order_by("-is_active", "-created_at")
        data = CryptoDeviceSerializer(devices, many=True).data
        return Response({"results": data, "count": len(data)})

    def post(self, request):
        serializer = RegisterCryptoDeviceSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        meta = extract_client_meta(request)

        device = register_crypto_device(
            user=request.user,
            device_name=serializer.validated_data.get("device_name") or meta["device_name"],
            platform=serializer.validated_data.get("platform") or meta["platform"],
            browser=serializer.validated_data.get("browser") or meta["browser"],
            identity_public_key=serializer.validated_data["identity_public_key"],
            signing_public_key=serializer.validated_data["signing_public_key"],
            signed_prekey=serializer.validated_data["signed_prekey"],
            one_time_prekeys=serializer.validated_data.get("one_time_prekeys", []),
            session_id=serializer.validated_data.get("session_id"),
            ip_address=meta["ip_address"],
        )
        return Response(CryptoDeviceSerializer(device).data, status=status.HTTP_201_CREATED)


class CryptoDeviceDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, device_id):
        meta = extract_client_meta(request)
        device = revoke_crypto_device(request.user, device_id, ip_address=meta["ip_address"])
        return Response(CryptoDeviceSerializer(device).data, status=status.HTTP_200_OK)


class DevicePreKeysReplenishView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = "crypto_keys"

    def post(self, request, device_id):
        serializer = ReplenishPreKeysSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        res = replenish_device_prekeys(
            user=request.user,
            device_id=device_id,
            signed_prekey=serializer.validated_data.get("signed_prekey"),
            one_time_prekeys=serializer.validated_data.get("one_time_prekeys"),
        )
        return Response(res, status=status.HTTP_200_OK)


class UserKeyBundlesView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = "crypto_keys"

    def get(self, request, user_id: int):
        bundles = get_user_key_bundles(request.user, user_id)
        return Response({"user_id": user_id, "devices": bundles, "count": len(bundles)})


class UserSessionListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        sessions = UserSession.objects.filter(
            user=request.user,
            revoked_at__isnull=True,
        ).order_by("-last_active_at")
        data = UserSessionSerializer(sessions, many=True).data
        return Response({"results": data, "count": len(data)})


class RevokeSessionView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, session_id):
        meta = extract_client_meta(request)
        session = revoke_user_session(request.user, session_id, ip_address=meta["ip_address"])
        return Response(UserSessionSerializer(session).data, status=status.HTTP_200_OK)


class RevokeOtherSessionsView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        meta = extract_client_meta(request)
        keep_id = request.data.get("keep_session_id") or None
        count = revoke_other_sessions(
            request.user,
            keep_session_id=keep_id,
            ip_address=meta["ip_address"],
        )
        return Response({"revoked_count": count}, status=status.HTTP_200_OK)


class TwoFactorStatusView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        config = TwoFactorConfig.objects.filter(user=request.user).first()
        remaining_codes = TwoFactorRecoveryCode.objects.filter(
            user=request.user,
            used_at__isnull=True,
        ).count()
        return Response(
            {
                "is_enabled": bool(config and config.is_enabled),
                "enabled_at": config.enabled_at.isoformat() if (config and config.enabled_at) else None,
                "remaining_recovery_codes": remaining_codes,
            }
        )


class TwoFactorSetupView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = "two_factor"

    def post(self, request):
        payload = setup_totp_2fa(request.user)
        return Response(payload, status=status.HTTP_200_OK)


class TwoFactorEnableConfirmView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = "two_factor"

    def post(self, request):
        meta = extract_client_meta(request)
        codes = confirm_enable_totp_2fa(
            user=request.user,
            code=request.data.get("code", ""),
            ip_address=meta["ip_address"],
        )
        return Response(
            {
                "is_enabled": True,
                "recovery_codes": codes,
            },
            status=status.HTTP_200_OK,
        )


class TwoFactorDisableView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = "two_factor"

    def post(self, request):
        meta = extract_client_meta(request)
        disable_totp_2fa(
            user=request.user,
            password=request.data.get("password", ""),
            ip_address=meta["ip_address"],
        )
        return Response({"is_enabled": False}, status=status.HTTP_200_OK)


class TwoFactorRegenerateCodesView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = "two_factor"

    def post(self, request):
        codes = regenerate_2fa_recovery_codes(
            user=request.user,
            password=request.data.get("password", ""),
        )
        return Response({"recovery_codes": codes}, status=status.HTTP_200_OK)


class SecurityActivityListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        qs = SecurityEvent.objects.filter(user=request.user).order_by("-created_at")
        paginator = SecurityPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        data = SecurityEventSerializer(page, many=True).data
        return paginator.get_paginated_response(data)


class AbuseReportListCreateView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = "abuse_report"

    def get(self, request):
        qs = AbuseReport.objects.filter(reporter=request.user).select_related("reported_user").order_by("-created_at")
        data = AbuseReportSerializer(qs[:50], many=True).data
        return Response({"results": data, "count": len(data)})

    def post(self, request):
        serializer = CreateAbuseReportSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        report = submit_abuse_report(
            reporter=request.user,
            category=serializer.validated_data["category"],
            description=serializer.validated_data.get("description", ""),
            reported_user_id=serializer.validated_data.get("reported_user_id"),
            reported_message_id=serializer.validated_data.get("reported_message_id"),
        )
        return Response(AbuseReportSerializer(report).data, status=status.HTTP_201_CREATED)


class AbuseReportReviewView(APIView):
    permission_classes = [IsAuthenticated, IsAdminUser]

    def patch(self, request, report_id):
        report = AbuseReport.objects.filter(id=report_id).first()
        if not report:
            return Response({"detail": "Report not found."}, status=status.HTTP_404_NOT_FOUND)

        next_status = request.data.get("status")
        if next_status not in AbuseReport.Status.values:
            return Response({"status": "Invalid status."}, status=status.HTTP_400_BAD_REQUEST)

        report.status = next_status
        report.reviewer = request.user
        report.reviewer_notes = str(request.data.get("reviewer_notes") or "")[:1000]
        report.reviewed_at = timezone.now()
        report.save(update_fields=["status", "reviewer", "reviewer_notes", "reviewed_at"])
        return Response(AbuseReportSerializer(report).data, status=status.HTTP_200_OK)
