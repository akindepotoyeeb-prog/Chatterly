from rest_framework import status
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Notification
from .serializers import NotificationSerializer
from .services import mark_all_notifications_read, mark_notification_read

class NotificationPagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = "page_size"
    max_page_size = 100

class NotificationListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        base_qs = Notification.objects.filter(recipient=request.user).select_related("actor")
        unread_count = base_qs.filter(is_read=False).count()

        if request.query_params.get("unread_only") == "true":
            base_qs = base_qs.filter(is_read=False)

        paginator = NotificationPagination()
        page = paginator.paginate_queryset(base_qs.order_by("-created_at"), request, view=self)
        serializer = NotificationSerializer(page, many=True)
        response = paginator.get_paginated_response(serializer.data)
        response.data["unread_count"] = unread_count
        return response

class MarkNotificationReadView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, notification_id):
        notification = mark_notification_read(request.user, notification_id)
        return Response(NotificationSerializer(notification).data, status=status.HTTP_200_OK)

class MarkAllNotificationsReadView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        updated_count = mark_all_notifications_read(request.user)
        return Response({"marked_read_count": updated_count}, status=status.HTTP_200_OK)
