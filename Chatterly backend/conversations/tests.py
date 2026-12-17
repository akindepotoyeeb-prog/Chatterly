from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from conversations.models import ConversationParticipant
from friends.models import FriendRequest, UserBlock

User = get_user_model()


class ConversationArchitectureTests(APITestCase):
    def setUp(self):
        self.alice = User.objects.create_user(
            username="alice_conv",
            email="alice.conv@example.com",
            first_name="Alice",
            last_name="Conv",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.bob = User.objects.create_user(
            username="bob_conv",
            email="bob.conv@example.com",
            first_name="Bob",
            last_name="Conv",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.charlie = User.objects.create_user(
            username="charlie_conv",
            email="charlie.conv@example.com",
            first_name="Charlie",
            last_name="Conv",
            password="StrongPassword123!",
            email_verified=True,
        )
        self.dave = User.objects.create_user(
            username="dave_conv",
            email="dave.conv@example.com",
            first_name="Dave",
            last_name="Conv",
            password="StrongPassword123!",
            email_verified=True,
        )

        # Alice is friends with Bob and Charlie; Dave is not friends with Alice
        FriendRequest.objects.create(
            sender=self.alice, receiver=self.bob, status=FriendRequest.Status.ACCEPTED
        )
        FriendRequest.objects.create(
            sender=self.alice, receiver=self.charlie, status=FriendRequest.Status.ACCEPTED
        )


    def test_direct_conversation_requires_friendship_and_is_idempotent(self):
        self.client.force_authenticate(user=self.alice)

        # Non-friend Dave cannot be messaged
        forbidden = self.client.post(
            "/api/conversations/direct/", {"user_id": self.dave.id}, format="json"
        )
        self.assertEqual(forbidden.status_code, status.HTTP_403_FORBIDDEN)

        # Friend Bob succeeds (201 on first create, 200 on repeat)
        first = self.client.post(
            "/api/conversations/direct/", {"user_id": self.bob.id}, format="json"
        )
        self.assertEqual(first.status_code, status.HTTP_201_CREATED)
        conv_id = first.data["id"]

        second = self.client.post(
            "/api/conversations/direct/", {"user_id": self.bob.id}, format="json"
        )
        self.assertEqual(second.status_code, status.HTTP_200_OK)
        self.assertEqual(second.data["id"], conv_id)

        # Non-participant Charlie gets 404 (IDOR protection)
        self.client.force_authenticate(user=self.charlie)
        intruder = self.client.get(f"/api/conversations/{conv_id}/")
        self.assertEqual(intruder.status_code, status.HTTP_404_NOT_FOUND)

    def test_group_creation_roles_membership_and_owner_leave_succession(self):
        self.client.force_authenticate(user=self.alice)
        create_res = self.client.post(
            "/api/conversations/groups/",
            {
                "title": "Project Alpha",
                "description": "Core team",
                "member_ids": [self.bob.id],
            },
            format="json",
        )
        self.assertEqual(create_res.status_code, status.HTTP_201_CREATED)
        group_id = create_res.data["id"]
        self.assertEqual(create_res.data["my_role"], "owner")

        # Regular member Bob cannot rename group
        self.client.force_authenticate(user=self.bob)
        denied = self.client.patch(
            f"/api/conversations/{group_id}/", {"title": "Hacked"}, format="json"
        )
        self.assertEqual(denied.status_code, status.HTTP_403_FORBIDDEN)

        # Owner Alice promotes Bob to admin and adds Charlie
        self.client.force_authenticate(user=self.alice)
        role_res = self.client.patch(
            f"/api/conversations/{group_id}/members/{self.bob.id}/role/",
            {"role": "admin"},
            format="json",
        )
        self.assertEqual(role_res.status_code, status.HTTP_200_OK)

        add_res = self.client.post(
            f"/api/conversations/{group_id}/members/",
            {"user_ids": [self.charlie.id]},
            format="json",
        )
        self.assertEqual(add_res.status_code, status.HTTP_200_OK)

        # Alice (owner) leaves -> Bob (admin) becomes new owner
        leave_res = self.client.post(f"/api/conversations/{group_id}/leave/")
        self.assertEqual(leave_res.status_code, status.HTTP_200_OK)

        bob_membership = ConversationParticipant.objects.get(
            conversation_id=group_id, user=self.bob
        )
        self.assertEqual(bob_membership.role, ConversationParticipant.Role.OWNER)

    def test_per_user_conversation_archiving_and_auto_unarchive(self):
        self.client.force_authenticate(user=self.alice)
        conv_res = self.client.post(
            "/api/conversations/direct/", {"user_id": self.bob.id}, format="json"
        )
        conv_id = conv_res.data["id"]

        # Alice archives the conversation -> excluded from Alice's main inbox, visible in ?archived=true
        arch_res = self.client.post(
            f"/api/conversations/{conv_id}/archive/", {"is_archived": True}, format="json"
        )
        self.assertEqual(arch_res.status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.get("/api/conversations/").data["count"], 0)
        self.assertEqual(self.client.get("/api/conversations/?archived=true").data["count"], 1)

        # Bob's inbox is unaffected (per-user archive isolation)
        self.client.force_authenticate(user=self.bob)
        self.assertEqual(self.client.get("/api/conversations/").data["count"], 1)

        # When Bob sends a new message, Alice's unmuted chat auto-unarchives
        self.client.post(
            f"/api/messages/conversations/{conv_id}/",
            {"content": "Hey Alice, unarchiving check!"},
            format="json",
        )
        self.client.force_authenticate(user=self.alice)
        self.assertEqual(self.client.get("/api/conversations/").data["count"], 1)