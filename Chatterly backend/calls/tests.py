from datetime import timedelta
from channels.testing import WebsocketCommunicator
from django.contrib.auth import get_user_model
from django.test import override_settings
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase, APITransactionTestCase

from calls.models import CallSession
from calls.tasks import cleanup_stale_calls_task
from config.asgi import application
from conversations.services import (
    create_group_conversation,
    get_or_create_direct_conversation,
)
from friends.models import FriendRequest, UserBlock
from notifications.models import Notification

User = get_user_model()

class VoiceAndVideoCallAPITests(APITestCase):
    def setUp(self):
        self.alice = User.objects.create_user(
            username="alice_call",
            email="alice.call@example.com",
            first_name="Alice",
            last_name="Call",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.bob = User.objects.create_user(
            username="bob_call",
            email="bob.call@example.com",
            first_name="Bob",
            last_name="Call",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.charlie = User.objects.create_user(
            username="charlie_call",
            email="charlie.call@example.com",
            first_name="Charlie",
            last_name="Call",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.stranger = User.objects.create_user(
            username="stranger_call",
            email="stranger.call@example.com",
            first_name="Stranger",
            last_name="Call",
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
            title="War Room",
            member_ids=[self.bob.id, self.charlie.id],
        )

    @override_settings(
        TURN_URLS="turn:turn.chatterly.test:3478?transport=udp",
        TURN_SECRET="super-secret-turn-hmac-key",
        LIVEKIT_URL="wss://livekit.chatterly.test",
        LIVEKIT_API_KEY="devkey",
        LIVEKIT_API_SECRET="devsecret_key_for_livekit_jwt_32bytes",
    )
    def test_ice_servers_and_group_call_sfu_token_authorization(self):
        self.client.force_authenticate(user=self.alice)

        ice_res = self.client.get("/api/calls/ice-servers/")
        self.assertEqual(ice_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(ice_res.data["iceServers"]), 2)
        self.assertIn("credential", ice_res.data["iceServers"][1])
        self.assertEqual(ice_res.data["sfu"]["provider"], "livekit")

        # Initiate group video call -> returns SFU JWT token
        grp_res = self.client.post(
            "/api/calls/initiate/",
            {"conversation_id": str(self.group_conv.id), "call_type": "video"},
            format="json",
        )
        self.assertEqual(grp_res.status_code, status.HTTP_201_CREATED)
        call_id = grp_res.data["id"]
        self.assertEqual(grp_res.data["call_scope"], "group")
        self.assertIsNotNone(grp_res.data["connection"]["sfu"]["token"])

        # Unauthorized stranger cannot view or join the group call (404)
        self.client.force_authenticate(user=self.stranger)
        self.assertEqual(
            self.client.get(f"/api/calls/{call_id}/").status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            self.client.post(f"/api/calls/{call_id}/join/").status_code,
            status.HTTP_404_NOT_FOUND,
        )

        # Group member Bob joins and leaves cleanly
        self.client.force_authenticate(user=self.bob)
        join_res = self.client.post(f"/api/calls/{call_id}/join/")
        self.assertEqual(join_res.status_code, status.HTTP_200_OK)
        self.assertEqual(join_res.data["status"], "active")

        leave_res = self.client.post(f"/api/calls/{call_id}/leave/")
        self.assertEqual(leave_res.status_code, status.HTTP_200_OK)

        # Host Alice ends group call for everyone
        self.client.force_authenticate(user=self.alice)
        end_res = self.client.post(f"/api/calls/{call_id}/end/")
        self.assertEqual(end_res.status_code, status.HTTP_200_OK)
        self.assertEqual(end_res.data["status"], "ended")

    def test_direct_call_lifecycle_reject_cancel_history_and_timeout_cleanup(self):
        self.client.force_authenticate(user=self.alice)

        # 1. Initiate direct voice call -> accept -> end
        c1 = self.client.post(
            "/api/calls/initiate/",
            {"conversation_id": str(self.direct_conv.id), "call_type": "voice"},
            format="json",
        )
        self.assertEqual(c1.status_code, status.HTTP_201_CREATED)
        call_1_id = c1.data["id"]
        self.assertEqual(c1.data["status"], "ringing")

        # Duplicate concurrent call in same chat is rejected
        dup = self.client.post(
            "/api/calls/initiate/",
            {"conversation_id": str(self.direct_conv.id), "call_type": "voice"},
            format="json",
        )
        self.assertEqual(dup.status_code, status.HTTP_400_BAD_REQUEST)

        # Bob accepts & Alice ends
        self.client.force_authenticate(user=self.bob)
        acc = self.client.post(f"/api/calls/{call_1_id}/accept/")
        self.assertEqual(acc.status_code, status.HTTP_200_OK)
        self.assertEqual(acc.data["status"], "accepted")

        self.client.force_authenticate(user=self.alice)
        end1 = self.client.post(f"/api/calls/{call_1_id}/end/")
        self.assertEqual(end1.status_code, status.HTTP_200_OK)
        self.assertEqual(end1.data["status"], "ended")

        # Accepting an already-ended call fails (400)
        self.client.force_authenticate(user=self.bob)
        bad_acc = self.client.post(f"/api/calls/{call_1_id}/accept/")
        self.assertEqual(bad_acc.status_code, status.HTTP_400_BAD_REQUEST)

        # 2. Initiate second call -> Bob rejects
        self.client.force_authenticate(user=self.alice)
        c2_id = self.client.post(
            "/api/calls/initiate/",
            {"conversation_id": str(self.direct_conv.id), "call_type": "video"},
            format="json",
        ).data["id"]

        self.client.force_authenticate(user=self.bob)
        rej = self.client.post(f"/api/calls/{c2_id}/reject/")
        self.assertEqual(rej.status_code, status.HTTP_200_OK)
        self.assertEqual(rej.data["status"], "rejected")

        # 3. Initiate third call -> simulate 45s ring timeout -> Celery cleanup marks missed
        self.client.force_authenticate(user=self.alice)
        c3_id = self.client.post(
            "/api/calls/initiate/",
            {"conversation_id": str(self.direct_conv.id), "call_type": "voice"},
            format="json",
        ).data["id"]
        CallSession.objects.filter(id=c3_id).update(
            created_at=timezone.now() - timedelta(seconds=60)
        )
        cleanup_res = cleanup_stale_calls_task()
        self.assertEqual(cleanup_res["missed_calls_closed"], 1)
        self.assertTrue(
            Notification.objects.filter(
                recipient=self.bob, type=Notification.Type.MISSED_CALL
            ).exists()
        )

        # Bob checks missed call history
        self.client.force_authenticate(user=self.bob)
        missed_hist = self.client.get("/api/calls/history/?filter=missed")
        self.assertEqual(missed_hist.status_code, status.HTTP_200_OK)
        self.assertEqual(missed_hist.data["count"], 1)

        # Blocking prevents future calls
        UserBlock.objects.create(blocker=self.bob, blocked=self.alice)
        self.client.force_authenticate(user=self.alice)
        blocked_call = self.client.post(
            "/api/calls/initiate/",
            {"conversation_id": str(self.direct_conv.id), "call_type": "voice"},
            format="json",
        )
        self.assertEqual(blocked_call.status_code, status.HTTP_403_FORBIDDEN)

@override_settings(
    CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}},
    CHANNEL_LAYERS={"default": {"BACKEND": "channels.layers.InMemoryChannelLayer"}},
)
class CallSignalingWebSocketTests(APITransactionTestCase):
    def setUp(self):
        self.alice = User.objects.create_user(
            username="alice_ws_call",
            email="alice.wscall@example.com",
            first_name="Alice",
            last_name="WSCall",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.bob = User.objects.create_user(
            username="bob_ws_call",
            email="bob.wscall@example.com",
            first_name="Bob",
            last_name="WSCall",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.intruder = User.objects.create_user(
            username="intruder_ws_call",
            email="intruder.wscall@example.com",
            first_name="Intruder",
            last_name="WSCall",
            password="StrongPassword123!",
            email_verified=True,
        )
        FriendRequest.objects.create(
            sender=self.alice, receiver=self.bob, status=FriendRequest.Status.ACCEPTED
        )
        self.conv, _ = get_or_create_direct_conversation(self.alice, self.bob.id)

    def _get_ticket(self, user) -> str:
        self.client.force_authenticate(user=user)
        return self.client.post("/api/auth/ws-ticket/").data["ticket"]

    async def test_webrtc_offer_answer_and_unauthorized_rejection(self):
        from asgiref.sync import sync_to_async

        def _create_call():
            self.client.force_authenticate(user=self.alice)
            res = self.client.post(
                "/api/calls/initiate/",
                {"conversation_id": str(self.conv.id), "call_type": "video"},
                format="json",
            )
            return res.data["id"]

        call_id = await sync_to_async(_create_call)()
        alice_ticket = await sync_to_async(self._get_ticket)(self.alice)
        bob_ticket = await sync_to_async(self._get_ticket)(self.bob)
        intruder_ticket = await sync_to_async(self._get_ticket)(self.intruder)
        headers = [(b"origin", b"http://testserver")]

        # Intruder cannot connect to /ws/calls/<call_id>/
        bad_comm = WebsocketCommunicator(
            application,
            f"/ws/calls/{call_id}/?ticket={intruder_ticket}",
            headers=headers,
        )
        ok_bad, _ = await bad_comm.connect()
        self.assertFalse(ok_bad)
        await bad_comm.disconnect()

        # Alice & Bob connect
        alice_comm = WebsocketCommunicator(
            application,
            f"/ws/calls/{call_id}/?ticket={alice_ticket}",
            headers=headers,
        )
        bob_comm = WebsocketCommunicator(
            application,
            f"/ws/calls/{call_id}/?ticket={bob_ticket}",
            headers=headers,
        )
        self.assertTrue((await alice_comm.connect())[0])
        self.assertTrue((await bob_comm.connect())[0])
        self.assertEqual((await alice_comm.receive_json_from())["event"], "call.ready")
        self.assertEqual((await bob_comm.receive_json_from())["event"], "call.ready")

        # Alice sends SDP offer -> Bob receives it with server-stamped sender_id
        await alice_comm.send_json_to(
            {
                "action": "call.offer",
                "target_user_id": self.bob.id,
                "sdp": {"type": "offer", "sdp": "v=0\r\no=- 123 2 IN IP4 127.0.0.1\r\n"},
            }
        )
        relayed = await bob_comm.receive_json_from()
        self.assertEqual(relayed["event"], "call.offer")
        self.assertEqual(relayed["data"]["sender_id"], self.alice.id)

        await alice_comm.disconnect()
        await bob_comm.disconnect()
