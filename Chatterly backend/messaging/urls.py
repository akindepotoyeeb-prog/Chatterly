from django.urls import path
from .views import (
    AttachmentDownloadView,
    ConversationAttachmentUploadView,
    ConversationMediaGalleryView,
    ConversationMessagesView,
    ConversationPinDetailView,
    ConversationPinsView,
    MarkConversationDeliveredView,
    MarkConversationReadView,
    MessageDeleteForEveryoneView,
    MessageDeleteForMeView,
    MessageEditView,
    MessageForwardView,
    MessageReactionView,
    MessageSearchView,
)

urlpatterns = [
    path(
        "search/",
        MessageSearchView.as_view(),
        name="message-search",
    ),
    path(
        "attachments/<uuid:attachment_id>/download/",
        AttachmentDownloadView.as_view(),
        name="attachment-download",
    ),
    path(
        "conversations/<uuid:conversation_id>/",
        ConversationMessagesView.as_view(),
        name="conversation-messages",
    ),
    path(
        "conversations/<uuid:conversation_id>/attachments/",
        ConversationAttachmentUploadView.as_view(),
        name="conversation-attachments",
    ),
    path(
        "conversations/<uuid:conversation_id>/media/",
        ConversationMediaGalleryView.as_view(),
        name="conversation-media-gallery",
    ),
    path(
        "conversations/<uuid:conversation_id>/pins/",
        ConversationPinsView.as_view(),
        name="conversation-pins",
    ),
    # path(
    #     "conversations/<uuid:conversation_id>/pins/<uuid:message_id>/",
    #     ConversationPinDetailView.as_view(),
    #     name="conversation-pin-detail",
    # ),
    path(
        "conversations/<uuid:conversation_id>/delivered/",
        MarkConversationDeliveredView.as_view(),
        name="conversation-mark-delivered",
    ),
    path(
        "conversations/<uuid:conversation_id>/read/",
        MarkConversationReadView.as_view(),
        name="conversation-mark-read",
    ),
    path(
        "<uuid:message_id>/",
        MessageEditView.as_view(),
        name="message-edit",
    ),
    path(
        "<uuid:message_id>/reactions/",
        MessageReactionView.as_view(),
        name="message-reactions",
    ),
    path(
        "<uuid:message_id>/forward/",
        MessageForwardView.as_view(),
        name="message-forward",
    ),
    path(
        "<uuid:message_id>/delete-for-me/",
        MessageDeleteForMeView.as_view(),
        name="message-delete-for-me",
    ),
    path(
        "<uuid:message_id>/delete-for-everyone/",
        MessageDeleteForEveryoneView.as_view(),
        name="message-delete-for-everyone",
    ),
]
