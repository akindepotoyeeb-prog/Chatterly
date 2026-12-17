from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from conversations.services import get_or_create_direct_conversation
from friends.services import accept_friend_request, send_friend_request
from messaging.services import send_text_message
from notifications.models import Notification
from notifications.services import create_notification

User = get_user_model()

class NotificationsSystemTests(APITestCase):
    def setUp(self):
        self.alice = User.objects.create_user(
            username="alice_notif",
            email="alice.notif@example.com",
            first_name="Alice",
            last_name="Notif",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.bob = User.objects.create_user(
            username="bob_notif",
            email="bob.notif@example.com",
            first_name="Bob",
            last_name="Notif",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.charlie = User.objects.create_user(
            username="charlie_notif",
            email="charlie.notif@example.com",
            first_name="Charlie",
            last_name="Notif",
            password="StrongPassword123!",
            email_verified=True,
        )

    def test_deduplication_and_end_to_end_notification_flows(self):
        # Deduplication prevents duplicate entries with same dedupe_key
        n1, created1 = create_notification(
            recipient_id=self.bob.id,
            actor_id=self.alice.id,
            notification_type=Notification.Type.FRIEND_REQUEST_RECEIVED,
            title="Test dedupe",
            dedupe_key="dedupe:test:1",
        )
        n2, created2 = create_notification(
            recipient_id=self.bob.id,
            actor_id=self.alice.id,
            notification_type=Notification.Type.FRIEND_REQUEST_RECEIVED,
            title="Test dedupe",
            dedupe_key="dedupe:test:1",
        )
        self.assertTrue(created1)
        self.assertFalse(created2)
        self.assertEqual(n1.id, n2.id)

        # Friend request -> notification to Bob; Accept -> notification to Alice
        req, _ = send_friend_request(self.alice, self.bob.id)
        accept_friend_request(self.bob, req.id)

        # Direct message -> notification to Bob
        conv, _ = get_or_create_direct_conversation(self.alice, self.bob.id)
        send_text_message(self.alice, conv.id, "Hey Bob, checking notifications!")

        # Bob lists notifications & marks single + read-all
        self.client.force_authenticate(user=self.bob)
        list_res = self.client.get("/api/notifications/")
        self.assertEqual(list_res.status_code, status.HTTP_200_OK)
        self.assertEqual(list_res.data["unread_count"], 3)
        first_id = list_res.data["results"][0]["id"]

        # Charlie cannot mark Bob's notification read (IDOR check)
        self.client.force_authenticate(user=self.charlie)
        idor = self.client.post(f"/api/notifications/{first_id}/read/")
        self.assertEqual(idor.status_code, status.HTTP_404_NOT_FOUND)

        # Bob marks single notification read, then read-all
        self.client.force_authenticate(user=self.bob)
        single_read = self.client.post(f"/api/notifications/{first_id}/read/")
        self.assertEqual(single_read.status_code, status.HTTP_200_OK)
        self.assertTrue(single_read.data["is_read"])

        read_all = self.client.post("/api/notifications/read-all/")
        self.assertEqual(read_all.status_code, status.HTTP_200_OK)
        self.assertEqual(read_all.data["marked_read_count"], 2)

        final_list = self.client.get("/api/notifications/")
        self.assertEqual(final_list.data["unread_count"], 0)
