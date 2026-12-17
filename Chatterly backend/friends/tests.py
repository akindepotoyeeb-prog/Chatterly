from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

User = get_user_model()


class FriendsAndBlockingAPITests(APITestCase):
    def setUp(self):
        self.alice = User.objects.create_user(
            username="alice",
            email="alice@example.com",
            first_name="Alice",
            last_name="Wonder",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.bob = User.objects.create_user(
            username="bob",
            email="bob@example.com",
            first_name="Bob",
            last_name="Builder",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.charlie = User.objects.create_user(
            username="charlie",
            email="charlie@example.com",
            first_name="Charlie",
            last_name="Chaplin",
            password="StrongPassword123!",
            email_verified=True,
        )

    def test_send_accept_list_and_unfriend_flow(self):
        self.client.force_authenticate(user=self.alice)
        res = self.client.post("/api/friends/requests/", {"receiver_id": self.bob.id}, format="json")
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        req_id = res.data["friend_request"]["id"]

        # Duplicate request fails
        dup = self.client.post("/api/friends/requests/", {"receiver_id": self.bob.id}, format="json")
        self.assertEqual(dup.status_code, status.HTTP_400_BAD_REQUEST)

        # Charlie cannot accept Bob's request (IDOR check)
        self.client.force_authenticate(user=self.charlie)
        idor = self.client.post(f"/api/friends/requests/{req_id}/accept/")
        self.assertEqual(idor.status_code, status.HTTP_403_FORBIDDEN)

        # Bob sees incoming request and accepts it
        self.client.force_authenticate(user=self.bob)
        incoming = self.client.get("/api/friends/requests/incoming/")
        self.assertEqual(incoming.data["count"], 1)

        acc = self.client.post(f"/api/friends/requests/{req_id}/accept/")
        self.assertEqual(acc.status_code, status.HTTP_200_OK)

        # Both see each other in /api/friends/
        friends = self.client.get("/api/friends/")
        self.assertEqual(friends.data["count"], 1)
        self.assertEqual(friends.data["results"][0]["username"], "alice")

        # Unfriend removes friendship
        unfriend = self.client.delete(f"/api/friends/{self.alice.id}/")
        self.assertEqual(unfriend.status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.get("/api/friends/").data["count"], 0)

    def test_reverse_pending_request_auto_accepts(self):
        self.client.force_authenticate(user=self.alice)
        self.client.post("/api/friends/requests/", {"receiver_id": self.bob.id}, format="json")

        self.client.force_authenticate(user=self.bob)
        res = self.client.post("/api/friends/requests/", {"receiver_id": self.alice.id}, format="json")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertTrue(res.data["auto_accepted"])
        self.assertEqual(self.client.get("/api/friends/").data["count"], 1)

    def test_blocking_severs_friendship_and_hides_from_search(self):
        self.client.force_authenticate(user=self.alice)
        req_id = self.client.post(
            "/api/friends/requests/", {"receiver_id": self.bob.id}, format="json"
        ).data["friend_request"]["id"]

        self.client.force_authenticate(user=self.bob)
        self.client.post(f"/api/friends/requests/{req_id}/accept/")

        # Alice blocks Bob
        self.client.force_authenticate(user=self.alice)
        block_res = self.client.post("/api/friends/blocks/", {"user_id": self.bob.id}, format="json")
        self.assertEqual(block_res.status_code, status.HTTP_201_CREATED)

        # Friendship is severed
        self.assertEqual(self.client.get("/api/friends/").data["count"], 0)

        # Bob cannot send friend request or find Alice in search
        self.client.force_authenticate(user=self.bob)
        blocked_req = self.client.post(
            "/api/friends/requests/", {"receiver_id": self.alice.id}, format="json"
        )
        self.assertEqual(blocked_req.status_code, status.HTTP_403_FORBIDDEN)

        search = self.client.get("/api/friends/search/?q=ali")
        self.assertEqual(search.data["count"], 0)

        # Alice unblocks Bob
        self.client.force_authenticate(user=self.alice)
        unblock = self.client.delete(f"/api/friends/blocks/{self.bob.id}/")
        self.assertEqual(unblock.status_code, status.HTTP_200_OK)
