import uuid
from channels.testing import WebsocketCommunicator
from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase, APITransactionTestCase

from config.asgi import application
from conversations.services import get_or_create_direct_conversation, create_group_conversation
from friends.models import FriendRequest

from django.test import override_settings

import io
import os
import shutil
import tempfile
from datetime import timedelta
from PIL import Image
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone

from messaging.models import Message, MessageAttachment, PinnedMessage
from messaging.tasks import cleanup_orphaned_message_media_task

User = get_user_model()


class MessagingRestAPITests(APITestCase):
    def setUp(self):
        self.alice = User.objects.create_user(
            username="alice_msg",
            email="alice.msg@example.com",
            first_name="Alice",
            last_name="Msg",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.bob = User.objects.create_user(
            username="bob_msg",
            email="bob.msg@example.com",
            first_name="Bob",
            last_name="Msg",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.charlie = User.objects.create_user(
            username="charlie_msg",
            email="charlie.msg@example.com",
            first_name="Charlie",
            last_name="Msg",
            password="StrongPassword123!",
            email_verified=True,
        )
        FriendRequest.objects.create(
            sender=self.alice, receiver=self.bob, status=FriendRequest.Status.ACCEPTED
        )
        self.conversation, _ = get_or_create_direct_conversation(self.alice, self.bob.id)

    def test_send_dedupe_reply_edit_receipts_and_deletions(self):
        self.client.force_authenticate(user=self.alice)
        client_id = str(uuid.uuid4())

        # Send message with client_msg_id
        send_res = self.client.post(
            f"/api/messages/conversations/{self.conversation.id}/",
            {"content": "Hello Bob!", "client_msg_id": client_id},
            format="json",
        )
        self.assertEqual(send_res.status_code, status.HTTP_201_CREATED)
        msg_id = send_res.data["id"]
        self.assertEqual(send_res.data["delivery_status"], "sent")

        # Duplicate client_msg_id returns existing message (200)
        dup_res = self.client.post(
            f"/api/messages/conversations/{self.conversation.id}/",
            {"content": "Hello Bob!", "client_msg_id": client_id},
            format="json",
        )
        self.assertEqual(dup_res.status_code, status.HTTP_200_OK)
        self.assertEqual(dup_res.data["id"], msg_id)

        # Edit message
        edit_res = self.client.patch(
            f"/api/messages/{msg_id}/",
            {"content": "Hello Bob (edited)!"},
            format="json",
        )
        self.assertEqual(edit_res.status_code, status.HTTP_200_OK)
        self.assertEqual(edit_res.data["content"], "Hello Bob (edited)!")
        self.assertIsNotNone(edit_res.data["edited_at"])

        # Non-member Charlie cannot read history (IDOR check)
        self.client.force_authenticate(user=self.charlie)
        intruder = self.client.get(f"/api/messages/conversations/{self.conversation.id}/")
        self.assertEqual(intruder.status_code, status.HTTP_404_NOT_FOUND)

        # Bob marks delivered & read, and replies
        self.client.force_authenticate(user=self.bob)
        self.client.post(f"/api/messages/conversations/{self.conversation.id}/delivered/")
        read_res = self.client.post(f"/api/messages/conversations/{self.conversation.id}/read/")
        self.assertEqual(read_res.data["count"], 1)

        reply_res = self.client.post(
            f"/api/messages/conversations/{self.conversation.id}/",
            {"content": "Hi Alice!", "reply_to_id": msg_id},
            format="json",
        )
        self.assertEqual(reply_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(reply_res.data["reply_to"]["id"], msg_id)

        # Bob deletes his reply for himself -> hidden for Bob, still visible to Alice
        reply_id = reply_res.data["id"]
        self.client.post(f"/api/messages/{reply_id}/delete-for-me/")
        bob_history = self.client.get(f"/api/messages/conversations/{self.conversation.id}/")
        self.assertEqual(bob_history.data["count"], 1)

        self.client.force_authenticate(user=self.alice)
        alice_history = self.client.get(f"/api/messages/conversations/{self.conversation.id}/")
        self.assertEqual(alice_history.data["count"], 2)

        # Alice deletes her first message for everyone
        del_all = self.client.post(f"/api/messages/{msg_id}/delete-for-everyone/")
        self.assertEqual(del_all.status_code, status.HTTP_200_OK)
        self.assertTrue(del_all.data["is_deleted"])
        self.assertEqual(del_all.data["content"], "This message was deleted.")


@override_settings(
    CACHES={
        "default": {
            "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        }
    },
    CHANNEL_LAYERS={
        "default": {
            "BACKEND": "channels.layers.InMemoryChannelLayer",
        }
    },
)
class WebSocketRealtimeTests(APITransactionTestCase):
    def setUp(self):
        self.alice = User.objects.create_user(
            username="alice_ws",
            email="alice.ws@example.com",
            first_name="Alice",
            last_name="WS",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.bob = User.objects.create_user(
            username="bob_ws",
            email="bob.ws@example.com",
            first_name="Bob",
            last_name="WS",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.intruder = User.objects.create_user(
            username="intruder_ws",
            email="intruder.ws@example.com",
            first_name="Intruder",
            last_name="WS",
            password="StrongPassword123!",
            email_verified=True,
        )
        FriendRequest.objects.create(
            sender=self.alice, receiver=self.bob, status=FriendRequest.Status.ACCEPTED
        )
        self.conversation, _ = get_or_create_direct_conversation(self.alice, self.bob.id)

    def _get_ticket(self, user) -> str:
        self.client.force_authenticate(user=user)
        res = self.client.post("/api/auth/ws-ticket/")
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        return res.data["ticket"]

    async def test_ticket_single_use_membership_enforcement_and_realtime_events(self):
        from asgiref.sync import sync_to_async

        alice_ticket = await sync_to_async(self._get_ticket)(self.alice)
        bob_ticket = await sync_to_async(self._get_ticket)(self.bob)
        intruder_ticket = await sync_to_async(self._get_ticket)(self.intruder)
        origin_headers = [(b"origin", b"http://testserver")]

        # Intruder cannot connect to Alice & Bob's conversation
        intruder_comm = WebsocketCommunicator(
            application,
            f"/ws/chat/{self.conversation.id}/?ticket={intruder_ticket}",
            headers=origin_headers,
        )
        connected, _ = await intruder_comm.connect()
        self.assertFalse(connected)
        await intruder_comm.disconnect()

        # Alice connects with valid ticket
        alice_comm = WebsocketCommunicator(
            application,
            f"/ws/chat/{self.conversation.id}/?ticket={alice_ticket}",
            headers=origin_headers,
        )
        connected_a, _ = await alice_comm.connect()
        self.assertTrue(connected_a)
        ready_a = await alice_comm.receive_json_from()
        self.assertEqual(ready_a["event"], "connection.ready")

        # Replaying Alice's already-consumed ticket fails
        replay_comm = WebsocketCommunicator(
            application,
            f"/ws/chat/{self.conversation.id}/?ticket={alice_ticket}",
            headers=origin_headers,
        )
        connected_replay, _ = await replay_comm.connect()
        self.assertFalse(connected_replay)
        await replay_comm.disconnect()

        # Bob connects with valid ticket
        bob_comm = WebsocketCommunicator(
            application,
            f"/ws/chat/{self.conversation.id}/?ticket={bob_ticket}",
            headers=origin_headers,
        )
        connected_b, _ = await bob_comm.connect()
        self.assertTrue(connected_b)
        await bob_comm.receive_json_from()

        # Alice sends a message over WebSocket -> both receive message.new
        client_msg_id = str(uuid.uuid4())
        await alice_comm.send_json_to(
            {
                "action": "message.send",
                "content": "Realtime hello!",
                "client_msg_id": client_msg_id,
            }
        )
        msg_event_a = await alice_comm.receive_json_from()
        msg_event_b = await bob_comm.receive_json_from()
        self.assertEqual(msg_event_a["event"], "message.new")
        self.assertEqual(msg_event_b["data"]["message"]["content"], "Realtime hello!")
        sent_msg_id = msg_event_b["data"]["message"]["id"]
        # self.assertEqual(msg_event_b["data"]["content"], "Realtime hello!")
        # sent_msg_id = msg_event_b["data"]["id"]

        # Bob marks read -> Alice receives receipt.updated
        await bob_comm.send_json_to(
            {
                "action": "message.read",
                "up_to_message_id": sent_msg_id,
            }
        )
        receipt_a = await alice_comm.receive_json_from()
        await bob_comm.receive_json_from()
        self.assertEqual(receipt_a["event"], "receipt.updated")
        self.assertEqual(receipt_a["data"]["status"], "read")
        self.assertIn(sent_msg_id, receipt_a["data"]["message_ids"])

        await alice_comm.disconnect()
        await bob_comm.disconnect()


PHASE4_MEDIA_ROOT = tempfile.mkdtemp(prefix="chatterly_phase4_media_")


def make_png_file(name="sample.png"):
    buf = io.BytesIO()
    img = Image.new("RGB", (48, 32), color=(79, 70, 229))
    img.save(buf, format="PNG")
    buf.seek(0)
    return SimpleUploadedFile(name, buf.read(), content_type="image/png")


def make_mp4_file(name="video.mp4"):
    ftyp = (24).to_bytes(4, "big") + b"ftyp" + b"isom" + (512).to_bytes(4, "big") + b"isomiso2"
    mdat = (16).to_bytes(4, "big") + b"mdat" + b"\x00" * 8
    return SimpleUploadedFile(name, ftyp + mdat, content_type="video/mp4")


def make_pdf_file(name="notes.pdf"):
    return SimpleUploadedFile(name, b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF", content_type="application/pdf")


def make_ogg_voice_file(name="voice.ogg"):
    return SimpleUploadedFile(name, b"OggS\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00AUDIO_DATA", content_type="audio/ogg")


@override_settings(MEDIA_ROOT=PHASE4_MEDIA_ROOT)
class Phase4AdvancedMessagingTests(APITransactionTestCase):

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(PHASE4_MEDIA_ROOT, ignore_errors=True)
        super().tearDownClass()

    from django.db import close_old_connections
    close_old_connections()

    def setUp(self):
        self.alice = User.objects.create_user(
            username="alice_p4",
            email="alice.p4@example.com",
            first_name="Alice",
            last_name="P4",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.bob = User.objects.create_user(
            username="bob_p4",
            email="bob.p4@example.com",
            first_name="Bob",
            last_name="P4",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.charlie = User.objects.create_user(
            username="charlie_p4",
            email="charlie.p4@example.com",
            first_name="Charlie",
            last_name="P4",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.stranger = User.objects.create_user(
            username="stranger_p4",
            email="stranger.p4@example.com",
            first_name="Stranger",
            last_name="P4",
            password="StrongPassword123!",
            email_verified=True,
        )
        FriendRequest.objects.create(
            sender=self.alice, receiver=self.bob, status=FriendRequest.Status.ACCEPTED
        )
        FriendRequest.objects.create(
            sender=self.alice, receiver=self.charlie, status=FriendRequest.Status.ACCEPTED
        )
        self.direct_conv, _ = get_or_create_direct_conversation(self.alice, self.bob.id)
        self.group_conv = create_group_conversation(
            creator=self.alice,
            title="Design Team",
            member_ids=[self.bob.id, self.charlie.id],
        )

    def test_attachments_voice_notes_and_protected_downloads(self):
        self.client.force_authenticate(user=self.alice)

        # 1. Valid image upload
        img_res = self.client.post(
            f"/api/messages/conversations/{self.direct_conv.id}/attachments/",
            {"files": [make_png_file()], "content": "Architecture diagram"},
            format="multipart",
        )
        self.assertEqual(img_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(img_res.data["message_type"], "image")
        att_id = img_res.data["attachments"][0]["id"]
        self.assertEqual(img_res.data["attachments"][0]["width"], 48)

        # Authorized Bob can download; unauthorized Stranger gets 404
        self.client.force_authenticate(user=self.bob)
        ok_dl = self.client.get(f"/api/messages/attachments/{att_id}/download/")
        self.assertEqual(ok_dl.status_code, status.HTTP_200_OK)
        ok_dl.close()

        self.client.force_authenticate(user=self.stranger)
        bad_dl = self.client.get(f"/api/messages/attachments/{att_id}/download/")
        self.assertEqual(bad_dl.status_code, status.HTTP_404_NOT_FOUND)

        # 2. Valid video & document uploads
        self.client.force_authenticate(user=self.alice)
        vid_res = self.client.post(
            f"/api/messages/conversations/{self.direct_conv.id}/attachments/",
            {"files": [make_mp4_file()]},
            format="multipart",
        )
        self.assertEqual(vid_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(vid_res.data["message_type"], "video")

        doc_res = self.client.post(
            f"/api/messages/conversations/{self.direct_conv.id}/attachments/",
            {"files": [make_pdf_file()]},
            format="multipart",
        )
        self.assertEqual(doc_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(doc_res.data["message_type"], "document")

        # 3. Executable disguised as PDF is rejected
        exe_fake = SimpleUploadedFile("virus.pdf", b"MZ\x90\x00FAKE_EXE", content_type="application/pdf")
        bad_doc = self.client.post(
            f"/api/messages/conversations/{self.direct_conv.id}/attachments/",
            {"files": [exe_fake]},
            format="multipart",
        )
        self.assertEqual(bad_doc.status_code, status.HTTP_400_BAD_REQUEST)

        # 4. Valid voice note with duration & waveform
        voice_res = self.client.post(
            f"/api/messages/conversations/{self.direct_conv.id}/attachments/",
            {
                "files": [make_ogg_voice_file()],
                "attachment_type": "voice",
                "duration_seconds": 14,
                "waveform": "[0.2, 0.6, 0.9, 0.4]",
            },
            format="multipart",
        )
        self.assertEqual(voice_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(voice_res.data["message_type"], "voice")
        self.assertEqual(voice_res.data["attachments"][0]["duration_seconds"], 14)

    def test_reactions_forwarding_pins_search_gallery_and_orphan_cleanup(self):
        self.client.force_authenticate(user=self.alice)
        msg_res = self.client.post(
            f"/api/messages/conversations/{self.direct_conv.id}/attachments/",
            {"files": [make_png_file("launch.png")], "content": "Launch banner"},
            format="multipart",
        )
        msg_id = msg_res.data["id"]

        # Bob reacts, updates reaction, and removes reaction
        self.client.force_authenticate(user=self.bob)
        r1 = self.client.post(
            f"/api/messages/{msg_id}/reactions/", {"emoji": "🔥"}, format="json"
        )
        self.assertEqual(r1.status_code, status.HTTP_200_OK)
        self.assertEqual(len(r1.data["reactions"]), 1)

        r2 = self.client.post(
            f"/api/messages/{msg_id}/reactions/", {"emoji": "❤️"}, format="json"
        )
        self.assertEqual(r2.data["reactions"][0]["emoji"], "❤️")

        # Forward to group conversation preserves attribution & file reference
        fwd_res = self.client.post(
            f"/api/messages/{msg_id}/forward/",
            {"conversation_ids": [str(self.group_conv.id)]},
            format="json",
        )
        self.assertEqual(fwd_res.status_code, status.HTTP_201_CREATED)
        fwd_msg = fwd_res.data["results"][0]
        self.assertTrue(fwd_msg["metadata"]["forwarded"])
        self.assertEqual(
            fwd_msg["metadata"]["forwarded_from"]["original_sender_username"], "alice_p4"
        )

        # Pinning in group: regular member Charlie is forbidden (403), owner Alice succeeds (201)
        self.client.force_authenticate(user=self.charlie)
        pin_denied = self.client.post(
            f"/api/messages/conversations/{self.group_conv.id}/pins/",
            {"message_id": fwd_msg["id"]},
            format="json",
        )
        self.assertEqual(pin_denied.status_code, status.HTTP_403_FORBIDDEN)

        self.client.force_authenticate(user=self.alice)
        pin_ok = self.client.post(
            f"/api/messages/conversations/{self.group_conv.id}/pins/",
            {"message_id": fwd_msg["id"]},
            format="json",
        )
        self.assertEqual(pin_ok.status_code, status.HTTP_201_CREATED)

        # Search messages & Media gallery
        search_res = self.client.get("/api/messages/search/?q=Launch&has_attachment=true")
        self.assertEqual(search_res.status_code, status.HTTP_200_OK)
        self.assertEqual(search_res.data["count"], 2)

        gallery_res = self.client.get(
            f"/api/messages/conversations/{self.group_conv.id}/media/?type=image"
        )
        self.assertEqual(gallery_res.status_code, status.HTTP_200_OK)
        self.assertEqual(gallery_res.data["count"], 1)

        # Deleting original message does NOT delete physical file still used by forwarded copy
        orig_att = MessageAttachment.objects.get(message_id=msg_id)
        shared_path = orig_att.file.name
        self.client.post(f"/api/messages/{msg_id}/delete-for-everyone/")
        self.assertTrue(default_storage.exists(shared_path))

        # Deleting pinned forwarded message removes PinnedMessage entry automatically
        self.client.post(f"/api/messages/{fwd_msg['id']}/delete-for-everyone/")
        self.assertEqual(
            PinnedMessage.objects.filter(conversation_id=self.group_conv.id).count(), 0
        )

        # Orphaned file cleanup task deletes stale unreferenced files
        orphan_path = default_storage.save(
            "message_attachments/2026/01/stale_orphan.txt", ContentFile(b"orphan")
        )
        full_orphan = os.path.join(PHASE4_MEDIA_ROOT, orphan_path)
        old_ts = (timezone.now() - timedelta(hours=30)).timestamp()
        os.utime(full_orphan, (old_ts, old_ts))

        cleanup_res = cleanup_orphaned_message_media_task()
        self.assertGreaterEqual(cleanup_res["deleted_orphaned_files"], 1)
        self.assertFalse(default_storage.exists(orphan_path))
