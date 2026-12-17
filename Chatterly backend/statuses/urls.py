from django.urls import path
from .views import (
    FriendStatusFeedView,
    MuteUserStatusView,
    MutedStatusUsersListView,
    MyStatusesView,
    StatusCreateView,
    StatusDetailView,
    StatusReactionView,
    StatusReplyView,
    StatusViewRecordView,
    StatusViewersListView,
    UserStatusesView,
)

urlpatterns = [
    path("", StatusCreateView.as_view(), name="status-create"),
    path("feed/", FriendStatusFeedView.as_view(), name="status-feed"),
    path("me/", MyStatusesView.as_view(), name="status-me"),
    path("muted/", MutedStatusUsersListView.as_view(), name="status-muted-list"),
    path("users/<int:user_id>/", UserStatusesView.as_view(), name="status-user-list"),
    path("users/<int:user_id>/mute/", MuteUserStatusView.as_view(), name="status-user-mute"),
    path("<uuid:status_id>/", StatusDetailView.as_view(), name="status-detail"),
    path("<uuid:status_id>/view/", StatusViewRecordView.as_view(), name="status-view"),
    path("<uuid:status_id>/viewers/", StatusViewersListView.as_view(), name="status-viewers"),
    path("<uuid:status_id>/react/", StatusReactionView.as_view(), name="status-react"),
    path("<uuid:status_id>/reply/", StatusReplyView.as_view(), name="status-reply"),
]
