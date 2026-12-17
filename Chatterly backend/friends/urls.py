from django.urls import path
from .views import (
    AcceptFriendRequestView,
    BlockListCreateView,
    CancelFriendRequestView,
    FriendListView,
    IncomingFriendRequestsView,
    OutgoingFriendRequestsView,
    RejectFriendRequestView,
    SendFriendRequestView,
    UnblockView,
    UnfriendView,
    UserSearchView,
)

urlpatterns = [
    path("", FriendListView.as_view(), name="friend-list"),
    path("<int:user_id>/", UnfriendView.as_view(), name="friend-unfriend"),
    path("search/", UserSearchView.as_view(), name="friend-user-search"),
    path("requests/", SendFriendRequestView.as_view(), name="friend-request-send"),
    path("requests/incoming/", IncomingFriendRequestsView.as_view(), name="friend-request-incoming"),
    path("requests/outgoing/", OutgoingFriendRequestsView.as_view(), name="friend-request-outgoing"),
    path("requests/<int:request_id>/accept/", AcceptFriendRequestView.as_view(), name="friend-request-accept"),
    path("requests/<int:request_id>/reject/", RejectFriendRequestView.as_view(), name="friend-request-reject"),
    path("requests/<int:request_id>/cancel/", CancelFriendRequestView.as_view(), name="friend-request-cancel"),
    path("blocks/", BlockListCreateView.as_view(), name="friend-blocks"),
    path("blocks/<int:user_id>/", UnblockView.as_view(), name="friend-unblock"),
]
