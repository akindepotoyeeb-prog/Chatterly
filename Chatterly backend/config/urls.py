"""
URL configuration for config project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/6.1/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""
import hmac
import os

from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.http import JsonResponse
from django.urls import include, path
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST


@require_GET
def health_check_view(request):
    return JsonResponse({"status": "ok", "service": "chatterly-backend"})


@csrf_exempt
@require_POST
def internal_cleanup_view(request):
    expected_token = os.getenv("MAINTENANCE_CRON_TOKEN", "").strip()
    provided_token = request.headers.get("X-Maintenance-Token", "").strip()

    if not expected_token or not hmac.compare_digest(provided_token, expected_token):
        return JsonResponse({"detail": "Unauthorized."}, status=403)

    from calls.tasks import cleanup_stale_calls_task
    from messaging.tasks import (
        cleanup_expired_disappearing_messages_task,
        cleanup_orphaned_message_media_task,
    )
    from statuses.tasks import cleanup_expired_statuses_task

    results = {
        "statuses": cleanup_expired_statuses_task.run(),
        "disappearing_messages": cleanup_expired_disappearing_messages_task.run(),
        "orphaned_media": cleanup_orphaned_message_media_task.run(),
        "stale_calls": cleanup_stale_calls_task.run(),
    }
    return JsonResponse({"status": "completed", "results": results})


urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/health/", health_check_view),
    path("api/internal/maintenance/cleanup/", internal_cleanup_view),
    path("api/auth/", include("accounts.urls")),
    path("api/friends/", include("friends.urls")),
    path("api/conversations/", include("conversations.urls")),
    path("api/messages/", include("messaging.urls")),
    path("api/notifications/", include("notifications.urls")),
    path("api/statuses/", include("statuses.urls")),
    path("api/calls/", include("calls.urls")),
    path("api/security/", include("security.urls")),
]

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
