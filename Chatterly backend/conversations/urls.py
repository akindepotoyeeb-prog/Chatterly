from django.urls import path
from .views import (
    ConversationDetailView,
    ConversationListView,
    DirectConversationView,
    GroupConversationCreateView,
    GroupMemberRemoveView,
    GroupMemberRoleView,
    GroupMembersAddView,
    LeaveGroupView,
    MuteConversationView,
    ArchiveConversationView,
    DisappearingMessagesSettingView,
)

urlpatterns = [
    path("", ConversationListView.as_view(), name="conversation-list"),
    path("direct/", DirectConversationView.as_view(), name="conversation-direct"),
    path("groups/", GroupConversationCreateView.as_view(), name="conversation-group-create"),
    path("<uuid:conversation_id>/", ConversationDetailView.as_view(), name="conversation-detail"),
    path("<uuid:conversation_id>/members/", GroupMembersAddView.as_view(), name="group-members-add"),
    path("<uuid:conversation_id>/members/<int:user_id>/", GroupMemberRemoveView.as_view(), name="group-member-remove"),
    path("<uuid:conversation_id>/members/<int:user_id>/role/", GroupMemberRoleView.as_view(), name="group-member-role"),
    path("<uuid:conversation_id>/leave/", LeaveGroupView.as_view(), name="group-leave"),
    path("<uuid:conversation_id>/mute/", MuteConversationView.as_view(), name="conversation-mute"),
    path("<uuid:conversation_id>/archive/", ArchiveConversationView.as_view(), name="conversation-archive"),
    path("<uuid:conversation_id>/disappearing/", DisappearingMessagesSettingView.as_view(), name="conversation-disappearing"),
]
