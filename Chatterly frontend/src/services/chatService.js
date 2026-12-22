import { request } from "./api.js";
import { normalizeUser } from "./friendService.js";

function unwrapList(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.results)) return data.results;
  return [];
}

const MESSAGE_TYPE_PREVIEWS = {
  image: "Photo",
  video: "Video",
  document: "Document",
  voice: "Voice note",
};

export function normalizeParticipant(raw) {
  if (!raw) return null;
  const userObj = raw.user && typeof raw.user === "object" ? raw.user : raw;
  const normalized = normalizeUser(userObj);
  return {
    ...normalized,
    role: raw.role || "member",
    joined_at: raw.joined_at || null,
  };
}

export function normalizeConversation(raw, currentUserId = null) {

  

  if (!raw) return null;

  const participants = Array.isArray(raw.participants)
    ? raw.participants.map(normalizeParticipant)
    : [];

  const isGroup = raw.type === "group";
  const otherParticipant = !isGroup
    ? participants.find((p) => p.id !== currentUserId) || participants[0] || null
    : null;

  const displayTitle = isGroup
    ? raw.title || "Untitled group"
    : otherParticipant?.displayName || raw.title || "Direct chat";

  const displayAvatar = isGroup
    ? raw.avatar || null
    : otherParticipant?.profile_picture || raw.avatar || null;

  const lastMsgObj =
    raw.last_message && typeof raw.last_message === "object"
      ? raw.last_message
      : null;

  const lastMessagePreview = lastMsgObj
    ? lastMsgObj.is_deleted
      ? "This message was deleted"
      : lastMsgObj.content ||
        MESSAGE_TYPE_PREVIEWS[lastMsgObj.message_type] ||
        ""
    : typeof raw.last_message === "string"
      ? raw.last_message
      : "";

  return {
    id: raw.id,
    type: raw.type || "direct",
    title: raw.title || "",
    description: raw.description || "",
    avatar: raw.avatar || null,
    displayTitle,
    displayAvatar,
    otherParticipant,

    participants,
    my_role: raw.my_role || "member",
    is_muted: Boolean(raw.is_muted),
    is_archived: Boolean(raw.is_archived),
    archived_at: raw.archived_at || null,
    pinned_count: Number(raw.pinned_count ?? 0),
    unread_count: Number(raw.unread_count ?? raw.unread ?? 0),
    last_message: lastMsgObj,
    lastMessagePreview,
    updated_at:
      lastMsgObj?.created_at ||
      raw.updated_at ||
      raw.last_message_at ||
      raw.created_at ||
      null,
    created_at: raw.created_at || null,
    disappearingSeconds: raw.disappearing_seconds ?? null,
    encryptionEpoch: raw.encryption_epoch ?? 1,
  };
}

export async function setConversationDisappearing(conversationId, disappearingSeconds) {
  return request(`/api/conversations/${conversationId}/disappearing/`, {
    method: "POST",
    auth: true,
    body: { disappearing_seconds: disappearingSeconds },
  });
}


export async function getConversations(currentUserId = null) {
  const data = await request("/api/conversations/", { auth: true });
  return unwrapList(data).map((item) =>
    normalizeConversation(item, currentUserId),
  );
}

export async function getArchivedConversations(currentUserId = null) {
  const data = await request("/api/conversations/?archived=true", { auth: true });
  return unwrapList(data).map((item) =>
    normalizeConversation(item, currentUserId),
  );
}

export async function toggleConversationArchive(conversationId, isArchived) {
  return request(`/api/conversations/${conversationId}/archive/`, {
    method: "POST",
    auth: true,
    body: { is_archived: Boolean(isArchived) },
  });
}

export async function getConversationDetail(conversationId, currentUserId = null) {
  const data = await request(`/api/conversations/${conversationId}/`, {
    auth: true,
  });
  return normalizeConversation(data, currentUserId);
}

export async function createOrGetDirectConversation(
  userId,
  currentUserId = null,
) {
  const data = await request("/api/conversations/direct/", {
    method: "POST",
    auth: true,
    body: { user_id: userId },
  });
  return normalizeConversation(data, currentUserId);
}

export async function createGroupConversation(
  { title, description = "", member_ids = [], avatar = null },
  currentUserId = null,
) {
  let body;
  if (avatar instanceof File) {
    const formData = new FormData();
    formData.append("title", title);
    if (description) formData.append("description", description);
    member_ids.forEach((id) => formData.append("member_ids", String(id)));
    formData.append("avatar", avatar);
    body = formData;
  } else {
    body = {
      title,
      description,
      member_ids,
    };
  }

  const data = await request("/api/conversations/groups/", {
    method: "POST",
    auth: true,
    body,
  });
  return normalizeConversation(data, currentUserId);
}

export async function updateGroupConversation(
  conversationId,
  { title, description, avatar },
  currentUserId = null,
) {
  let body;
  if (avatar instanceof File) {
    const formData = new FormData();
    if (title !== undefined) formData.append("title", title);
    if (description !== undefined) formData.append("description", description);
    formData.append("avatar", avatar);
    body = formData;
  } else {
    body = {};
    if (title !== undefined) body.title = title;
    if (description !== undefined) body.description = description;
  }

  const data = await request(`/api/conversations/${conversationId}/`, {
    method: "PATCH",
    auth: true,
    body,
  });
  return normalizeConversation(data, currentUserId);
}

export async function addGroupMembers(conversationId, userIds) {
  return request(`/api/conversations/${conversationId}/members/`, {
    method: "POST",
    auth: true,
    body: { user_ids: userIds },
  });
}

export async function removeGroupMember(conversationId, userId) {
  return request(`/api/conversations/${conversationId}/members/${userId}/`, {
    method: "DELETE",
    auth: true,
  });
}

export async function updateGroupMemberRole(conversationId, userId, role) {
  return request(
    `/api/conversations/${conversationId}/members/${userId}/role/`,
    {
      method: "PATCH",
      auth: true,
      body: { role },
    },
  );
}

export async function leaveGroupConversation(conversationId) {
  return request(`/api/conversations/${conversationId}/leave/`, {
    method: "POST",
    auth: true,
  });
}

export async function toggleConversationMute(conversationId, isMuted) {
  return request(`/api/conversations/${conversationId}/mute/`, {
    method: "POST",
    auth: true,
    body: { is_muted: Boolean(isMuted) },
  });
}
