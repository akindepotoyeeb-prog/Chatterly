import io
import shutil
import tempfile
from datetime import timedelta
from PIL import Image

from cryptography.hazmat.primitives.hashes import SHA1
from cryptography.hazmat.primitives.twofactor.totp import TOTP
import base64
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from conversations.models import Conversation
from conversations.services import create_group_conversation, get_or_create_direct_conversation
from friends.models import FriendRequest
from messaging.models import Message
from messaging.tasks import cleanup_expired_disappearing_messages_task
from notifications.models import Notification
from security.models import OneTimePreKey, SecurityEvent
from rest_framework.test  import APITransactionTestCase

User = get_user_model()
PHASE6_MEDIA_ROOT = tempfile.mkdtemp(prefix="chatterly_phase6_media_")


def make_png(name="secret.png"):
    buf = io.BytesIO()
    img = Image.new("RGB", (32, 32), color=(99, 102, 241))
    img.save(buf, format="PNG")
    buf.seek(0)
    return SimpleUploadedFile(name, buf.read(), content_type="image/png")


@override_settings(MEDIA_ROOT=PHASE6_MEDIA_ROOT)
class Phase6SecurityAndE2EETests(APITransactionTestCase):
    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(PHASE6_MEDIA_ROOT, ignore_errors=True)
        super().tearDownClass()

    def setUp(self):
        self.alice = User.objects.create_user(
            username="alice_sec",
            email="alice.sec@example.com",
            first_name="Alice",
            last_name="Sec",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.bob = User.objects.create_user(
            username="bob_sec",
            email="bob.sec@example.com",
            first_name="Bob",
            last_name="Sec",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.stranger = User.objects.create_user(
            username="stranger_sec",
            email="stranger.sec@example.com",
            first_name="Stranger",
            last_name="Sec",
            password="StrongPassword123!",
            email_verified=True,
        )
        FriendRequest.objects.create(
            sender=self.alice, receiver=self.bob, status=FriendRequest.Status.ACCEPTED
        )

    def _register_device_for(self, user, name="Chrome on Windows"):
        self.client.force_authenticate(user=user)
        res = self.client.post(
            "/api/security/devices/",
            {
                "device_name": name,
                "platform": "Windows",
                "browser": "Chrome",
                "identity_public_key": {"kty": "EC", "crv": "P-256", "x": f"x_{user.id}", "y": "y1"},
                "signing_public_key": {"kty": "EC", "crv": "P-256", "x": f"sx_{user.id}", "y": "sy1"},
                "signed_prekey": {
                    "key_id": 1,
                    "public_key": {"kty": "EC", "crv": "P-256", "x": "spk_x", "y": "spk_y"},
                    "signature": "base64sig",
                },
                "one_time_prekeys": [
                    {"key_id": 101, "public_key": {"kty": "EC", "x": "otpk1"}},
                    {"key_id": 102, "public_key": {"kty": "EC", "x": "otpk2"}},
                ],
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        return res.data["id"]

    def test_e2ee_devices_keys_encrypted_messages_view_once_and_disappearing(self):
        alice_dev = self._register_device_for(self.alice, "Alice Laptop")
        bob_dev = self._register_device_for(self.bob, "Bob Phone")

        # Stranger cannot fetch Bob's key bundle (403)
        self.client.force_authenticate(user=self.stranger)
        bad_keys = self.client.get(f"/api/security/keys/{self.bob.id}/")
        self.assertEqual(bad_keys.status_code, status.HTTP_403_FORBIDDEN)

        # Alice fetches Bob's key bundle -> consumes 1 OTPK
        self.client.force_authenticate(user=self.alice)
        bundle_res = self.client.get(f"/api/security/keys/{self.bob.id}/")
        self.assertEqual(bundle_res.status_code, status.HTTP_200_OK)
        self.assertEqual(bundle_res.data["devices"][0]["one_time_prekey"]["key_id"], 101)
        self.assertEqual(
            OneTimePreKey.objects.filter(device_id=bob_dev, consumed_at__isnull=True).count(),
            1,
        )

        # Create direct conversation & enable 5-minute disappearing messages
        conv, _ = get_or_create_direct_conversation(self.alice, self.bob.id)
        disp_res = self.client.post(
            f"/api/conversations/{conv.id}/disappearing/",
            {"disappearing_seconds": 300},
            format="json",
        )
        self.assertEqual(disp_res.status_code, status.HTTP_200_OK)

        # Alice sends an E2EE message -> server stores empty content & generic notification preview
        enc_res = self.client.post(
            f"/api/messages/conversations/{conv.id}/",
            {
                "is_encrypted": True,
                "encryption_version": 1,
                "sender_device_id": alice_dev,
                "encrypted_payload": {
                    "ciphertext": "BASE64_CIPHERTEXT_BLOB",
                    "iv": "BASE64_IV",
                    "wrapped_keys": {bob_dev: {"wrapped_cek": "WRAPPED_KEY_FOR_BOB"}},
                },
            },
            format="json",
        )
        self.assertEqual(enc_res.status_code, status.HTTP_201_CREATED)
        msg_id = enc_res.data["id"]
        saved = Message.objects.get(id=msg_id)
        self.assertEqual(saved.content, "")
        self.assertIsNotNone(saved.expires_at)

        notif = Notification.objects.filter(recipient=self.bob, type=Notification.Type.NEW_MESSAGE).latest("created_at")
        self.assertEqual(notif.body, "New encrypted message")

        # Server-side search excludes E2EE messages
        self.assertEqual(
            self.client.get("/api/messages/search/?q=BASE64").data["count"],
            0,
        )

        # Alice sends a view-once photo -> Bob views once (200), repeat view returns 410 Gone
        vo_res = self.client.post(
            f"/api/messages/conversations/{conv.id}/attachments/",
            {"files": [make_png()], "is_view_once": "true"},
            format="multipart",
        )
        self.assertEqual(vo_res.status_code, status.HTTP_201_CREATED)
        vo_att_id = vo_res.data["attachments"][0]["id"]

        self.client.force_authenticate(user=self.bob)
        first_dl = self.client.get(f"/api/messages/attachments/{vo_att_id}/download/")
        self.assertEqual(first_dl.status_code, status.HTTP_200_OK)
        first_dl.close()

        second_dl = self.client.get(f"/api/messages/attachments/{vo_att_id}/download/")
        self.assertEqual(second_dl.status_code, status.HTTP_410_GONE)

        # Simulate disappearing message expiration -> excluded from history and purged by Celery
        Message.objects.filter(conversation=conv).update(
            expires_at=timezone.now() - timedelta(minutes=1)
        )
        self.assertEqual(
            self.client.get(f"/api/messages/conversations/{conv.id}/").data["count"],
            0,
        )
        purge = cleanup_expired_disappearing_messages_task()
        self.assertGreaterEqual(purge["expired_messages_deleted"], 2)

        # Group epoch rotation when device is revoked
        grp = create_group_conversation(self.alice, "Secure Group", member_ids=[self.bob.id])
        self.assertEqual(grp.encryption_epoch, 1)
        self.client.force_authenticate(user=self.alice)
        self.client.delete(f"/api/security/devices/{alice_dev}/")
        grp.refresh_from_db()
        self.assertEqual(grp.encryption_epoch, 2)

    def test_two_factor_totp_replay_protection_sessions_privacy_and_reports(self):
        self.client.force_authenticate(user=self.alice)

        # 1. Setup & enable TOTP 2FA
        setup_res = self.client.post("/api/security/2fa/setup/")
        self.assertEqual(setup_res.status_code, status.HTTP_200_OK)
        secret_b32 = setup_res.data["secret"]

        raw_key = base64.b32decode(secret_b32.upper(), casefold=True)
        totp = TOTP(key=raw_key, length=6, algorithm=SHA1(), time_step=30)

        now_ts = int(timezone.now().timestamp())
        code_now = totp.generate(now_ts).decode("ascii")

        enable_res = self.client.post(
            "/api/security/2fa/enable/", {"code": code_now}, format="json"
        )
        self.assertEqual(enable_res.status_code, status.HTTP_200_OK)
        recovery_codes = enable_res.data["recovery_codes"]
        self.assertEqual(len(recovery_codes), 8)

        # 2. Login without 2FA returns 202 Accepted; replaying same TOTP fails; recovery code succeeds once
        self.client.credentials()
        step1 = self.client.post(
            "/api/auth/login/",
            {"identifier": "alice_sec", "password": "StrongPassword123!"},
            format="json",
        )
        self.assertEqual(step1.status_code, status.HTTP_202_ACCEPTED)
        self.assertTrue(step1.data["requires_2fa"])

        replay_login = self.client.post(
            "/api/auth/login/",
            {"identifier": "alice_sec", "password": "StrongPassword123!", "totp_code": code_now},
            format="json",
        )
        self.assertEqual(replay_login.status_code, status.HTTP_400_BAD_REQUEST)

        rec_login = self.client.post(
            "/api/auth/login/",
            {
                "identifier": "alice_sec",
                "password": "StrongPassword123!",
                "recovery_code": recovery_codes[0],
            },
            format="json",
        )
        self.assertEqual(rec_login.status_code, status.HTTP_200_OK)
        self.assertIn("session_id", rec_login.data)

        # 3. Advanced privacy controls (who_can_message="nobody", who_can_call="nobody")
        self.client.force_authenticate(user=self.bob)
        self.client.patch(
            "/api/auth/privacy/",
            {"who_can_message": "nobody", "who_can_call": "nobody"},
            format="json",
        )

        self.client.force_authenticate(user=self.alice)
        msg_denied = self.client.post(
            "/api/conversations/direct/", {"user_id": self.bob.id}, format="json"
        )
        self.assertEqual(msg_denied.status_code, status.HTTP_403_FORBIDDEN)

        # 4. Abuse report submission & duplicate prevention
        rep1 = self.client.post(
            "/api/security/reports/",
            {"reported_user_id": self.bob.id, "category": "spam", "description": "Test report"},
            format="json",
        )
        self.assertEqual(rep1.status_code, status.HTTP_201_CREATED)

        rep2 = self.client.post(
            "/api/security/reports/",
            {"reported_user_id": self.bob.id, "category": "spam"},
            format="json",
        )
        self.assertEqual(rep2.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertTrue(SecurityEvent.objects.filter(user=self.alice).exists())
