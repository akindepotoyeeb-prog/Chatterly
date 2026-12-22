from django.urls import path
from .views import (
    AcceptCallView,
    ActiveCallsView,
    CallDetailView,
    CallHistoryView,
    CancelCallView,
    EndCallView,
    IceServersConfigView,
    InitiateCallView,
    JoinGroupCallView,
    LeaveGroupCallView,
    RejectCallView,
)

urlpatterns = [
    path("ice-servers/", IceServersConfigView.as_view(), name="call-ice-servers"),
    path("initiate/", InitiateCallView.as_view(), name="call-initiate"),
    path("active/", ActiveCallsView.as_view(), name="call-active"),
    path("history/", CallHistoryView.as_view(), name="call-history"),
    path("<uuid:call_id>/", CallDetailView.as_view(), name="call-detail"),
    path("<uuid:call_id>/accept/", AcceptCallView.as_view(), name="call-accept"),
    path("<uuid:call_id>/reject/", RejectCallView.as_view(), name="call-reject"),
    path("<uuid:call_id>/cancel/", CancelCallView.as_view(), name="call-cancel"),
    path("<uuid:call_id>/end/", EndCallView.as_view(), name="call-end"),
    path("<uuid:call_id>/join/", JoinGroupCallView.as_view(), name="call-join"),
    path("<uuid:call_id>/leave/", LeaveGroupCallView.as_view(), name="call-leave"),
]

