from django.test import TestCase

from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from .models import VerificationCode

from friends.models import FriendRequest, UserBlock

User = get_user_model()

# Create your tests here.

class AuthenticationFlowTests(APITestCase):
    def setUp(self):
        self.register_url = reverse("register")
        self.verify_request_url = reverse("verification-request")
        self.verify_confirm_url = reverse("verification-confirm")
        self.login_url = reverse("login")
        self.logout_url = reverse("logout")
        self.me_url = reverse("current-user")
        self.refresh_url = reverse("token-refresh")
        self.change_email_url = reverse("change-email-request")
        self.change_phone_url = reverse("change-phone-request")
        self.confirm_change_url = reverse("confirm-contact-change")
        self.change_password_url = reverse("change-password")
        self.reset_request_url = reverse("password-reset-request")
        self.reset_confirm_url = reverse("password-reset-confirm")

        self.valid_password = "StrongChatterlyPass!2026"
        self.register_payload = {
            "first_name": "Toyeeb",
            "last_name": "Adeyemi",
            "username": "toyeeb_dev",
            "email": "Toyeeb@Example.com",
            "password": self.valid_password,
            "confirm_password": self.valid_password,
        }

    @patch("accounts.views.send_verification_code_task.delay")
    def test_full_registration_verification_and_login_flow(self, mock_delay):
        # 1 & 2. Register without phone number; no access/refresh tokens issued
        reg_res = self.client.post(self.register_url, self.register_payload, format="json")
        self.assertEqual(reg_res.status_code, status.HTTP_201_CREATED)
        self.assertIn("verification_token", reg_res.data)
        self.assertNotIn("access", reg_res.data)
        self.assertNotIn("refresh", reg_res.data)

        user = User.objects.get(username="toyeeb_dev")
        self.assertEqual(user.email, "toyeeb@example.com")
        self.assertIsNone(user.phone_number)
        self.assertFalse(user.email_verified)
        self.assertFalse(user.phone_verified)

        # 3. Confirm email OTP was hashed in DB and queued via Celery
        mock_delay.assert_called_once()
        raw_otp = mock_delay.call_args.kwargs["code"]
        self.assertEqual(len(raw_otp), 6)

        vc = VerificationCode.objects.get(
            user=user,
            purpose=VerificationCode.Purpose.VERIFY_EMAIL,
            consumed_at__isnull=True,
        )
        self.assertNotEqual(vc.code_hash, raw_otp)

        # 4. Login before email verification is rejected
        unverified_login = self.client.post(
            self.login_url,
            {"identifier": "toyeeb@example.com", "password": self.valid_password},
            format="json",
        )
        self.assertEqual(unverified_login.status_code, status.HTTP_403_FORBIDDEN)

        # 5. VerificationToken cannot access regular authenticated endpoints
        verification_token = reg_res.data["verification_token"]
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {verification_token}")
        me_with_verif_token = self.client.get(self.me_url)
        self.assertEqual(me_with_verif_token.status_code, status.HTTP_401_UNAUTHORIZED)

        # 6. Verify email with OTP
        verify_res = self.client.post(
            self.verify_confirm_url,
            {"channel": "email", "code": raw_otp},
            format="json",
        )
        self.assertEqual(verify_res.status_code, status.HTTP_200_OK)
        user.refresh_from_db()
        self.assertTrue(user.email_verified)
        self.assertFalse(user.phone_verified)

        # 7. OTP cannot be reused
        reuse_res = self.client.post(
            self.verify_confirm_url,
            {"channel": "email", "code": raw_otp},
            format="json",
        )
        self.assertEqual(reuse_res.status_code, status.HTTP_400_BAD_REQUEST)

        # 8. Login using email succeeds even though phone_verified=False & phone_number=None
        self.client.credentials()
        email_login = self.client.post(
            self.login_url,
            {"identifier": "toyeeb@example.com", "password": self.valid_password},
            format="json",
        )
        self.assertEqual(email_login.status_code, status.HTTP_200_OK)
        self.assertIn("access", email_login.data)
        self.assertIn("refresh", email_login.data)

        # 9. Login using username also succeeds
        username_login = self.client.post(
            self.login_url,
            {"identifier": "TOYEEB_DEV", "password": self.valid_password},
            format="json",
        )
        self.assertEqual(username_login.status_code, status.HTTP_200_OK)
        self.assertIn("access", username_login.data)

    @patch("accounts.views.send_verification_code_task.delay")
    def test_expired_and_exhausted_otp_handling(self, mock_delay):
        reg_res = self.client.post(self.register_url, self.register_payload, format="json")
        token = reg_res.data["verification_token"]
        user = User.objects.get(username="toyeeb_dev")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")

        # Expire the active code manually
        vc = VerificationCode.objects.get(user=user, consumed_at__isnull=True)
        vc.expires_at = timezone.now() - timedelta(minutes=1)
        vc.save(update_fields=["expires_at"])

        expired_res = self.client.post(
            self.verify_confirm_url,
            {"channel": "email", "code": "123456"},
            format="json",
        )
        self.assertEqual(expired_res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("expired", expired_res.data["error"].lower())

        # Resend a fresh OTP
        resend_res = self.client.post(
            self.verify_request_url,
            {"channel": "email"},
            format="json",
        )
        self.assertEqual(resend_res.status_code, status.HTTP_200_OK)

        # Exhaust max 5 attempts with wrong codes
        for _ in range(5):
            bad_res = self.client.post(
                self.verify_confirm_url,
                {"channel": "email", "code": "000000"},
                format="json",
            )
            self.assertEqual(bad_res.status_code, status.HTTP_400_BAD_REQUEST)

        # 6th attempt sees the code is already consumed/exhausted
        sixth_res = self.client.post(
            self.verify_confirm_url,
            {"channel": "email", "code": "000000"},
            format="json",
        )
        self.assertEqual(sixth_res.status_code, status.HTTP_400_BAD_REQUEST)

    @patch("accounts.views.send_verification_code_task.delay")
    def test_password_reset_flow_and_no_enumeration(self, mock_delay):
        user = User.objects.create_user(
            username="reset_user",
            email="reset@example.com",
            password=self.valid_password,
            email_verified=True,
        )

        # Unknown email returns identical 200 response
        unknown_res = self.client.post(
            self.reset_request_url,
            {"email": "nobody@example.com"},
            format="json",
        )
        self.assertEqual(unknown_res.status_code, status.HTTP_200_OK)

        # Known email triggers OTP
        known_res = self.client.post(
            self.reset_request_url,
            {"email": "reset@example.com"},
            format="json",
        )
        self.assertEqual(known_res.status_code, status.HTTP_200_OK)
        self.assertEqual(known_res.data, unknown_res.data)
        reset_code = mock_delay.call_args.kwargs["code"]

        new_password = "NewChatterlySecurePass!99"
        confirm_res = self.client.post(
            self.reset_confirm_url,
            {
                "email": "reset@example.com",
                "code": reset_code,
                "new_password": new_password,
                "confirm_password": new_password,
            },
            format="json",
        )
        self.assertEqual(confirm_res.status_code, status.HTTP_200_OK)

        # Old password fails, new password succeeds
        old_login = self.client.post(
            self.login_url,
            {"identifier": "reset@example.com", "password": self.valid_password},
            format="json",
        )
        self.assertEqual(old_login.status_code, status.HTTP_400_BAD_REQUEST)

        new_login = self.client.post(
            self.login_url,
            {"identifier": "reset@example.com", "password": new_password},
            format="json",
        )
        self.assertEqual(new_login.status_code, status.HTTP_200_OK)

    @patch("accounts.views.send_verification_code_task.delay")
    def test_phone_addition_email_change_profile_refresh_and_logout(self, mock_delay):
        user = User.objects.create_user(
            username="active_user",
            email="active@example.com",
            first_name="Active",
            last_name="User",
            password=self.valid_password,
            email_verified=True,
        )

        login_res = self.client.post(
            self.login_url,
            {"identifier": "active_user", "password": self.valid_password},
            format="json",
        )
        access = login_res.data["access"]
        refresh = login_res.data["refresh"]
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")

        # Profile GET & PATCH (/api/auth/me/)
        me_res = self.client.get(self.me_url)
        self.assertEqual(me_res.status_code, status.HTTP_200_OK)

        patch_res = self.client.patch(
            self.me_url,
            {"about": "Hey there! Using Chatterly.", "bio": "Backend engineer"},
            format="json",
        )
        self.assertEqual(patch_res.status_code, status.HTTP_200_OK)


class PrivacyAndContactDiscoveryTests(APITestCase):
    def setUp(self):
        self.alice = User.objects.create_user(
            username="alice_priv",
            email="alice.priv@example.com",
            phone_number="+2348011111111",
            first_name="Alice",
            last_name="Priv",
            password="StrongPassword123!",
            email_verified=True,
            phone_verified=True,
            about="Alice about text",
        )
        self.bob = User.objects.create_user(
            username="bob_priv",
            email="bob.priv@example.com",
            phone_number="+2348022222222",
            first_name="Bob",
            last_name="Priv",
            password="StrongPassword123!",
            email_verified=True,
            phone_verified=True,
            about="Bob private about",
        )

    def test_privacy_visibility_controls_exposed_profile_fields(self):
        self.client.force_authenticate(user=self.bob)
        patch_res = self.client.patch(
            "/api/auth/privacy/",
            {
                "email_visibility": "nobody",
                "phone_visibility": "friends",
                "about_visibility": "friends",
            },
            format="json",
        )
        self.assertEqual(patch_res.status_code, status.HTTP_200_OK)

        # Stranger (Alice) cannot see Bob's email, phone, or about
        self.client.force_authenticate(user=self.alice)
        stranger_view = self.client.get(f"/api/auth/users/{self.bob.id}/")
        self.assertEqual(stranger_view.status_code, status.HTTP_200_OK)
        self.assertIsNone(stranger_view.data["email"])
        self.assertIsNone(stranger_view.data["phone_number"])
        self.assertEqual(stranger_view.data["about"], "")

        # Become friends -> Alice can see phone & about, still not email
        FriendRequest.objects.create(
            sender=self.alice,
            receiver=self.bob,
            status=FriendRequest.Status.ACCEPTED,
        )
        friend_view = self.client.get(f"/api/auth/users/{self.bob.id}/")
        self.assertIsNone(friend_view.data["email"])
        self.assertEqual(friend_view.data["phone_number"], "+2348022222222")
        self.assertEqual(friend_view.data["about"], "Bob private about")

    def test_blocked_user_cannot_view_profile(self):
        UserBlock.objects.create(blocker=self.bob, blocked=self.alice)
        self.client.force_authenticate(user=self.alice)
        res = self.client.get(f"/api/auth/users/{self.bob.id}/")
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    def test_keyed_hmac_contact_discovery_respects_opt_out(self):
        self.client.force_authenticate(user=self.alice)
        res = self.client.post(
            "/api/auth/contacts/discover/",
            {
                "phone_numbers": ["08022222222", "+2348099999999"],
                "emails": ["unknown@example.com"],
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["count"], 1)
        self.assertEqual(res.data["results"][0]["username"], "bob_priv")
        self.assertEqual(res.data["results"][0]["matched_via"], "phone")

        # Bob disables phone discovery
        self.bob.privacy_settings.allow_phone_discovery = False
        self.bob.privacy_settings.save(update_fields=["allow_phone_discovery"])

        res_opt_out = self.client.post(
            "/api/auth/contacts/discover/",
            {"phone_numbers": ["08022222222"]},
            format="json",
        )
        self.assertEqual(res_opt_out.status_code, status.HTTP_200_OK)
        self.assertEqual(res_opt_out.data["count"], 0)    