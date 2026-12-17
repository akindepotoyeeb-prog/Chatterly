from django.urls import path
from rest_framework_simplejwt.views import TokenRefreshView
from .views import (
    ChangeEmailRequestView,
    ChangePasswordView,
    ChangePhoneRequestView,
    ConfirmContactChangeView,
    ContactDiscoveryView,
    CurrentUserView,
    LoginView,
    LogoutView,
    PasswordResetConfirmView,
    PasswordResetRequestView,
    PrivacySettingsView,
    PublicUserProfileView,
    RegisterView,
    VerificationRequestView,
    VerifyContactView,
    WebSocketTicketView
)

urlpatterns = [
    path("register/", RegisterView.as_view(), name="register"),
    path("verification/request/", VerificationRequestView.as_view(), name="verification-request"),
    path("verification/confirm/", VerifyContactView.as_view(), name="verification-confirm"),
    path("login/", LoginView.as_view(), name="login"),
    path("logout/", LogoutView.as_view(), name="logout"),
    path("me/", CurrentUserView.as_view(), name="current-user"),
    path("privacy/", PrivacySettingsView.as_view(), name="privacy-settings"),
    path("users/<int:user_id>/", PublicUserProfileView.as_view(), name="public-user-profile"),
    path("contacts/discover/", ContactDiscoveryView.as_view(), name="contact-discovery"),
    path("token/refresh/", TokenRefreshView.as_view(), name="token-refresh"),
    path("email/change/request/", ChangeEmailRequestView.as_view(), name="change-email-request"),
    path("phone/change/request/", ChangePhoneRequestView.as_view(), name="change-phone-request"),
    path("contact/change/confirm/", ConfirmContactChangeView.as_view(), name="confirm-contact-change"),
    path("password/change/", ChangePasswordView.as_view(), name="change-password"),
    path("password/reset/request/", PasswordResetRequestView.as_view(), name="password-reset-request"),
    path("password/reset/confirm/", PasswordResetConfirmView.as_view(), name="password-reset-confirm"),
    path("ws-ticket/", WebSocketTicketView.as_view(), name="ws-ticket"),
]
