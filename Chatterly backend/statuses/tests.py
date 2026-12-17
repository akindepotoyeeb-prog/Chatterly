import io
import shutil
import tempfile
import uuid
from datetime import timedelta
from PIL import Image

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from conversations.models import Conversation
from friends.models import FriendRequest, UserBlock
from messaging.models import Message
from notifications.models import Notification
from statuses.models import Status, StatusView
from statuses.tasks import cleanup_expired_statuses_task

User = get_user_model()
TEMP_MEDIA_ROOT = tempfile.mkdtemp(prefix="chatterly_status_test_media_")


def make_test_image(name="photo.png", fmt="PNG", color=(34, 197, 94)):
    buf = io.BytesIO()
    img = Image.new("RGB", (64, 64), color=color)
    img.save(buf, format=fmt)
    buf.seek(0)
    content_type = "image/png" if fmt == "PNG" else "image/jpeg"
    return SimpleUploadedFile(name, buf.read(), content_type=content_type)


def make_test_mp4(name="clip.mp4"):
    # Minimal valid ISO BMFF 'ftypisom' header (24 bytes)
    ftyp_box = (24).to_bytes(4, "big") + b"ftyp" + b"isom" + (512).to_bytes(4, "big") + b"isomiso2"
    mdat_box = (16).to_bytes(4, "big") + b"mdat" + b"\x00" * 8
    return SimpleUploadedFile(name, ftyp_box + mdat_box, content_type="video/mp4")


@override_settings(MEDIA_ROOT=TEMP_MEDIA_ROOT)
class StatusAndStoriesBackendTests(APITestCase):
    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(TEMP_MEDIA_ROOT, ignore_errors=True)
        super().tearDownClass()

    def setUp(self):
        self.alice = User.objects.create_user(
            username="alice_st",
            email="alice.st@example.com",
            first_name="Alice",
            last_name="Story",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.bob = User.objects.create_user(
            username="bob_st",
            email="bob.st@example.com",
            first_name="Bob",
            last_name="Friend",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.charlie = User.objects.create_user(
            username="charlie_st",
            email="charlie.st@example.com",
            first_name="Charlie",
            last_name="Friend",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.stranger = User.objects.create_user(
            username="stranger_st",
            email="stranger.st@example.com",
            first_name="Stranger",
            last_name="User",
            password="StrongPassword123!",
            email_verified=True,
        )

        # Alice is friends with Bob and Charlie; Stranger is not friends with anyone
        FriendRequest.objects.create(
            sender=self.alice, receiver=self.bob, status=FriendRequest.Status.ACCEPTED
        )
        FriendRequest.objects.create(
            sender=self.alice, receiver=self.charlie, status=FriendRequest.Status.ACCEPTED
        )

    def test_create_text_image_video_and_reject_invalid_uploads(self):
        # Unauthenticated creation fails
        unauth = self.client.post(
            "/api/statuses/",
            {"status_type": "text", "text_content": "Anon"},
            format="json",
        )
        self.assertEqual(unauth.status_code, status.HTTP_401_UNAUTHORIZED)

        self.client.force_authenticate(user=self.alice)

        # 1. Text status
        text_res = self.client.post(
            "/api/statuses/",
            {
                "status_type": "text",
                "text_content": "Building Chatterly Phase 3!",
                "background_color": "#4f46e5",
                "font_style": "sans",
            },
            format="json",
        )
        self.assertEqual(text_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(text_res.data["status_type"], "text")
        self.assertEqual(text_res.data["views_count"], 0)

        # 2. Image status (filename is UUID-sanitized, no internal path exposed)
        img_res = self.client.post(
            "/api/statuses/",
            {
                "status_type": "image",
                "text_content": "Sunset view",
                "media_file": make_test_image("my_secret_local_path.png", "PNG"),
            },
            format="multipart",
        )
        self.assertEqual(img_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(img_res.data["status_type"], "image")
        self.assertEqual(img_res.data["media_metadata"]["mime_type"], "image/png")
        self.assertNotIn("my_secret_local_path", img_res.data["media_url"])

        # 3. Video status
        vid_res = self.client.post(
            "/api/statuses/",
            {
                "status_type": "video",
                "text_content": "Quick clip",
                "media_file": make_test_mp4("clip.mp4"),
            },
            format="multipart",
        )
        self.assertEqual(vid_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(vid_res.data["status_type"], "video")
        self.assertEqual(vid_res.data["media_metadata"]["mime_type"], "video/mp4")

        # Multiple statuses from same user appear in /api/statuses/me/
        me_res = self.client.get("/api/statuses/me/")
        self.assertEqual(me_res.status_code, status.HTTP_200_OK)
        self.assertEqual(me_res.data["count"], 3)

        # 4. Spoofed file disguised as .jpg is rejected by Pillow inspection
        fake_img = SimpleUploadedFile(
            "malicious.jpg",
            b"<html><script>alert(1)</script></html>",
            content_type="image/jpeg",
        )
        bad_img_res = self.client.post(
            "/api/statuses/",
            {"status_type": "image", "media_file": fake_img},
            format="multipart",
        )
        self.assertEqual(bad_img_res.status_code, status.HTTP_400_BAD_REQUEST)

        # 5. Spoofed file disguised as .mp4 is rejected by header inspection
        fake_vid = SimpleUploadedFile(
            "fake.mp4",
            b"NOT_A_VALID_MP4_CONTAINER_HEADER_BYTES",
            content_type="video/mp4",
        )
        bad_vid_res = self.client.post(
            "/api/statuses/",
            {"status_type": "video", "media_file": fake_vid},
            format="multipart",
        )
        self.assertEqual(bad_vid_res.status_code, status.HTTP_400_BAD_REQUEST)

    def test_audience_privacy_controls_blocking_and_idor_protection(self):
        self.client.force_authenticate(user=self.alice)

        # Cannot add non-friend Stranger to audience list
        bad_audience = self.client.post(
            "/api/statuses/",
            {
                "status_type": "text",
                "text_content": "Private",
                "privacy_type": "only_share_with",
                "included_user_ids": [self.stranger.id],
            },
            format="json",
        )
        self.assertEqual(bad_audience.status_code, status.HTTP_403_FORBIDDEN)

        # Alice posts with friends_except=[Charlie] -> Bob sees it, Charlie & Stranger do not
        res = self.client.post(
            "/api/statuses/",
            {
                "status_type": "text",
                "text_content": "For Bob only",
                "privacy_type": "friends_except",
                "excluded_user_ids": [self.charlie.id],
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        status_id = res.data["id"]

        # Bob can see it in feed and direct detail (but views_count & audience are hidden)
        self.client.force_authenticate(user=self.bob)
        bob_feed = self.client.get("/api/statuses/feed/")
        self.assertEqual(bob_feed.data["count"], 1)
        bob_detail = self.client.get(f"/api/statuses/{status_id}/")
        self.assertEqual(bob_detail.status_code, status.HTTP_200_OK)
        self.assertIsNone(bob_detail.data["views_count"])
        self.assertIsNone(bob_detail.data["audience"])

        # Bob cannot modify Alice's audience
        bob_patch = self.client.patch(
            f"/api/statuses/{status_id}/",
            {"privacy_type": "my_friends"},
            format="json",
        )
        self.assertEqual(bob_patch.status_code, status.HTTP_403_FORBIDDEN)

        # Excluded friend Charlie gets empty feed and 404 on direct UUID (IDOR protection)
        self.client.force_authenticate(user=self.charlie)
        self.assertEqual(self.client.get("/api/statuses/feed/").data["count"], 0)
        self.assertEqual(
            self.client.get(f"/api/statuses/{status_id}/").status_code,
            status.HTTP_404_NOT_FOUND,
        )

        # Stranger gets empty feed and 404 on direct UUID
        self.client.force_authenticate(user=self.stranger)
        self.assertEqual(self.client.get("/api/statuses/feed/").data["count"], 0)
        self.assertEqual(
            self.client.get(f"/api/statuses/{status_id}/").status_code,
            status.HTTP_404_NOT_FOUND,
        )

        # If Alice blocks Bob, Bob immediately loses access dynamically
        UserBlock.objects.create(blocker=self.alice, blocked=self.bob)
        self.client.force_authenticate(user=self.bob)
        self.assertEqual(self.client.get("/api/statuses/feed/").data["count"], 0)
        self.assertEqual(
            self.client.get(f"/api/statuses/{status_id}/").status_code,
            status.HTTP_404_NOT_FOUND,
        )

    def test_view_tracking_duplicate_prevention_and_owner_privacy(self):
        self.client.force_authenticate(user=self.alice)
        status_id = self.client.post(
            "/api/statuses/",
            {"status_type": "text", "text_content": "Track my views"},
            format="json",
        ).data["id"]

        # Owner viewing own status does NOT record a view
        own_view = self.client.post(f"/api/statuses/{status_id}/view/")
        self.assertEqual(own_view.status_code, status.HTTP_200_OK)
        self.assertFalse(own_view.data["recorded"])
        self.assertEqual(own_view.data["status"]["views_count"], 0)

        # Bob views twice -> only 1 StatusView row created
        self.client.force_authenticate(user=self.bob)
        v1 = self.client.post(f"/api/statuses/{status_id}/view/")
        v2 = self.client.post(f"/api/statuses/{status_id}/view/")
        self.assertTrue(v1.data["recorded"])
        self.assertFalse(v2.data["recorded"])
        self.assertEqual(StatusView.objects.filter(status_id=status_id).count(), 1)

        # Non-owner Bob cannot access viewer list
        forbidden_viewers = self.client.get(f"/api/statuses/{status_id}/viewers/")
        self.assertEqual(forbidden_viewers.status_code, status.HTTP_403_FORBIDDEN)

        # Owner Alice sees views_count=1 and Bob in /viewers/
        self.client.force_authenticate(user=self.alice)
        viewers_res = self.client.get(f"/api/statuses/{status_id}/viewers/")
        self.assertEqual(viewers_res.status_code, status.HTTP_200_OK)
        self.assertEqual(viewers_res.data["count"], 1)
        self.assertEqual(viewers_res.data["results"][0]["viewer"]["username"], "bob_st")

    def test_reactions_and_replies_via_existing_direct_conversations(self):
        self.client.force_authenticate(user=self.alice)
        status_id = self.client.post(
            "/api/statuses/",
            {"status_type": "text", "text_content": "New launch day!"},
            format="json",
        ).data["id"]

        # Unauthorized Stranger cannot react or reply
        self.client.force_authenticate(user=self.stranger)
        unauth_react = self.client.post(
            f"/api/statuses/{status_id}/react/", {"emoji": "🔥"}, format="json"
        )
        self.assertEqual(unauth_react.status_code, status.HTTP_404_NOT_FOUND)

        # Bob reacts, changes reaction, and removes reaction
        self.client.force_authenticate(user=self.bob)
        r1 = self.client.post(
            f"/api/statuses/{status_id}/react/", {"emoji": "🔥"}, format="json"
        )
        self.assertEqual(r1.status_code, status.HTTP_200_OK)
        self.assertEqual(r1.data["my_reaction"], "🔥")

        r2 = self.client.post(
            f"/api/statuses/{status_id}/react/", {"emoji": "❤️"}, format="json"
        )
        self.assertEqual(r2.data["my_reaction"], "❤️")
        self.assertEqual(len(r2.data["reaction_summary"]), 1)

        # Bob replies to Alice's status -> creates direct conversation + message with status_reply metadata
        reply_res = self.client.post(
            f"/api/statuses/{status_id}/reply/",
            {"content": "Congratulations Alice!"},
            format="json",
        )
        self.assertEqual(reply_res.status_code, status.HTTP_201_CREATED)
        conv_id = reply_res.data["conversation_id"]
        msg_id = reply_res.data["message"]["id"]

        # Replying again reuses the exact same direct conversation
        reply_res_2 = self.client.post(
            f"/api/statuses/{status_id}/reply/",
            {"content": "So excited for this!"},
            format="json",
        )
        self.assertEqual(reply_res_2.data["conversation_id"], conv_id)
        self.assertEqual(Conversation.objects.filter(type="direct").count(), 1)

        saved_msg = Message.objects.get(id=msg_id)
        self.assertEqual(saved_msg.metadata["status_reply"]["status_id"], status_id)

        # Alice received notifications for reactions and replies
        self.assertTrue(
            Notification.objects.filter(
                recipient=self.alice, type=Notification.Type.STATUS_REPLY
            ).exists()
        )
        self.assertTrue(
            Notification.objects.filter(
                recipient=self.alice, type=Notification.Type.STATUS_REACTION
            ).exists()
        )

        # Bob removes reaction
        del_react = self.client.delete(f"/api/statuses/{status_id}/react/")
        self.assertEqual(del_react.status_code, status.HTTP_200_OK)
        self.assertIsNone(del_react.data["my_reaction"])

    def test_muting_deletion_and_24h_expiration_cleanup(self):
        self.client.force_authenticate(user=self.alice)
        s1 = self.client.post(
            "/api/statuses/",
            {
                "status_type": "image",
                "text_content": "Expiring image",
                "media_file": make_test_image("expire.png", "PNG"),
            },
            format="multipart",
        ).data
        s2 = self.client.post(
            "/api/statuses/",
            {"status_type": "text", "text_content": "Deletable status"},
            format="json",
        ).data

        # Bob mutes Alice's statuses -> hidden from default feed, still friends, visible with include_muted=true
        self.client.force_authenticate(user=self.bob)
        mute_res = self.client.post(f"/api/statuses/users/{self.alice.id}/mute/")
        self.assertEqual(mute_res.status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.get("/api/statuses/feed/").data["count"], 0)
        self.assertEqual(
            self.client.get("/api/statuses/feed/?include_muted=true").data["count"], 1
        )

        # Bob cannot delete Alice's status
        del_forbidden = self.client.delete(f"/api/statuses/{s2['id']}/")
        self.assertEqual(del_forbidden.status_code, status.HTTP_403_FORBIDDEN)

        # Bob unmutes Alice
        unmute_res = self.client.delete(f"/api/statuses/users/{self.alice.id}/mute/")
        self.assertEqual(unmute_res.status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.get("/api/statuses/feed/").data["count"], 1)

        # Alice deletes s2 -> immediately disappears
        self.client.force_authenticate(user=self.alice)
        del_ok = self.client.delete(f"/api/statuses/{s2['id']}/")
        self.assertEqual(del_ok.status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.get("/api/statuses/me/").data["count"], 1)

        # Simulate 24-hour expiration on s1 -> excluded immediately even before Celery runs
        status_obj = Status.objects.get(id=s1["id"])
        storage = status_obj.media_file.storage
        stored_path = status_obj.media_file.name
        self.assertTrue(storage.exists(stored_path))

        status_obj.expires_at = timezone.now() - timedelta(minutes=1)
        status_obj.save(update_fields=["expires_at"])

        self.assertEqual(self.client.get("/api/statuses/me/").data["count"], 0)
        self.assertEqual(
            self.client.get(f"/api/statuses/{s1['id']}/").status_code,
            status.HTTP_404_NOT_FOUND,
        )

        # Run Celery cleanup task -> removes expired media file and marks media_cleaned_at
        cleanup_result = cleanup_expired_statuses_task()
        self.assertGreaterEqual(cleanup_result["media_cleaned"], 1)
        self.assertFalse(storage.exists(stored_path))

        # Re-running cleanup task is completely idempotent
        retry_result = cleanup_expired_statuses_task()
        self.assertEqual(retry_result["media_cleaned"], 0)


