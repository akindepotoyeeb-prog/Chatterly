import { request } from "./api.js";

/**
 * Unwraps paginated ({ results: [...] }) or plain array DRF responses.
 */
function unwrapList(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.results)) return data.results;
  return [];
}

/**
 * Normalizes a user object returned by friends, search, request, or block endpoints.
 * Strictly preserves privacy-filtered fields (username is always present; email,
 * phone_number, about, and profile_picture are only shown when permitted by backend).
 */
export function normalizeUser(raw) {
  if (!raw) return null;
  const u = raw.user && typeof raw.user === "object" ? raw.user : raw;
  const fullName = `${u.first_name || ""} ${u.last_name || ""}`.trim();

  return {
    id: u.id,
    username: u.username || "",
    first_name: u.first_name || "",
    last_name: u.last_name || "",
    displayName: fullName || u.username || "Chatterly User",
    profile_picture: u.profile_picture || u.avatar || null,
    about: u.about ?? null,
    bio: u.bio ?? null,
    email: u.email ?? null,
    phone_number: u.phone_number ?? null,
    is_online: typeof u.is_online === "boolean" ? u.is_online : undefined,
    last_seen_at: u.last_seen_at ?? null,
    relationship_status:
      raw.relationship_status || u.relationship_status || "none",
    request_id: raw.request_id || u.request_id || null,
  };
}

export async function getFriends() {
  const data = await request("/api/friends/", { auth: true });
  return unwrapList(data).map(normalizeUser);
}

export async function removeFriend(userId) {
  return request(`/api/friends/${userId}/`, {
    method: "DELETE",
    auth: true,
  });
}

export async function searchUsers(query) {
  const q = String(query || "").trim();
  if (q.length < 2) return [];
  const data = await request(
    `/api/friends/search/?q=${encodeURIComponent(q)}`,
    { auth: true },
  );
  return unwrapList(data).map(normalizeUser);
}

export async function getIncomingRequests() {
  const data = await request("/api/friends/requests/incoming/", { auth: true });
  return unwrapList(data).map((item) => ({
    id: item.id,
    created_at: item.created_at,
    status: item.status || "pending",
    user: normalizeUser(item.sender || item.from_user || item.user || item),
  }));
}

export async function getOutgoingRequests() {
  const data = await request("/api/friends/requests/outgoing/", { auth: true });
  return unwrapList(data).map((item) => ({
    id: item.id,
    created_at: item.created_at,
    status: item.status || "pending",
    user: normalizeUser(item.receiver || item.to_user || item.user || item),
  }));
}

export async function sendFriendRequest(receiverId) {
  return request("/api/friends/requests/", {
    method: "POST",
    auth: true,
    body: { receiver_id: receiverId },
  });
}

export async function acceptFriendRequest(requestId) {
  return request(`/api/friends/requests/${requestId}/accept/`, {
    method: "POST",
    auth: true,
  });
}

export async function rejectFriendRequest(requestId) {
  return request(`/api/friends/requests/${requestId}/reject/`, {
    method: "POST",
    auth: true,
  });
}

export async function cancelFriendRequest(requestId) {
  return request(`/api/friends/requests/${requestId}/cancel/`, {
    method: "POST",
    auth: true,
  });
}

export async function getBlockedUsers() {
  const data = await request("/api/friends/blocks/", { auth: true });
  return unwrapList(data).map((item) => ({
    blockId: item.id,
    created_at: item.created_at,
    user: normalizeUser(item.blocked || item.blocked_user || item.user || item),
  }));
}

export async function blockUser(userId) {
  return request("/api/friends/blocks/", {
    method: "POST",
    auth: true,
    body: { user_id: userId },
  });
}

export async function unblockUser(userId) {
  return request(`/api/friends/blocks/${userId}/`, {
    method: "DELETE",
    auth: true,
  });
}

export async function getOrCreateDirectConversation(userId) {
  return request("/api/conversations/direct/", {
    method: "POST",
    auth: true,
    body: { user_id: userId },
  });
}

/**
 * Discover matching Chatterly users via POST /api/auth/contacts/discover/.
 * Sends up to 100 normalized phone numbers and/or emails; backend uses keyed
 * HMAC-SHA256 matching and never stores the address book.
 */
export async function discoverContacts({ phone_numbers = [], emails = [] }) {
  const data = await request("/api/auth/contacts/discover/", {
    method: "POST",
    auth: true,
    body: {
      phone_numbers,
      emails,
    },
  });

  const rawList = Array.isArray(data?.results) ? data.results : unwrapList(data);
  return {
    results: rawList.map(normalizeUser),
    count: typeof data?.count === "number" ? data.count : rawList.length,
  };
}
