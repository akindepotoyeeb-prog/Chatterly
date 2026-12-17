import { request } from "./api.js";

/**
 * Normalizes a Message object from REST or WebSocket payloads into a consistent shape.
 */
export function normalizeMessage(raw) {
  if (!raw) return null;

  const senderObj =
    raw.sender && typeof raw.sender === "object" ? raw.sender : null;
  const senderId = senderObj?.id ?? raw.sender_id ?? raw.sender ?? null;
  const senderName = senderObj
    ? `${senderObj.first_name || ""} ${senderObj.last_name || ""}`.trim() ||
      senderObj.username ||
      "User"
    : raw.sender_name || raw.sender_username || "User";

  const replyObj =
    raw.reply_to && typeof raw.reply_to === "object" ? raw.reply_to : null;

  return {
    id: raw.id,
    conversation_id: raw.conversation_id || raw.conversation || null,
    client_msg_id: raw.client_msg_id || null,
    sender_id: senderId,
    sender_name: senderName,
    sender_username: senderObj?.username || raw.sender_username || "",
    sender_avatar:
      senderObj?.profile_picture || senderObj?.avatar || raw.sender_avatar || null,
    message_type: raw.message_type || "text",
    content: raw.is_deleted ? "" : (raw.content ?? raw.text ?? ""),
    is_deleted: Boolean(raw.is_deleted),
    is_edited: Boolean(raw.is_edited || raw.edited_at),
    edited_at: raw.edited_at || null,
    reply_to_id: replyObj?.id || raw.reply_to_id || null,
    reply_to: replyObj
      ? {
          id: replyObj.id,
          content: replyObj.is_deleted
            ? "This message was deleted"
            : replyObj.content || "",
          sender_name:
            replyObj.sender?.first_name ||
            replyObj.sender?.username ||
            replyObj.sender_name ||
            "Message",
          is_deleted: Boolean(replyObj.is_deleted),
        }
      : null,
    status_reply:
      raw.metadata && typeof raw.metadata.status_reply === "object"
        ? raw.metadata.status_reply
        : null,
    status: raw.status || (raw.read_at ? "read" : raw.delivered_at ? "delivered" : "sent"),
    delivered_at: raw.delivered_at || null,
    read_at: raw.read_at || null,
    created_at: raw.created_at || raw.sentAt || new Date().toISOString(),
    optimistic: Boolean(raw.optimistic),
  };
}

/**
 * Fetches paginated message history (backend returns newest first; we return
 * chronological oldest-to-newest order for chat rendering).
 */
export async function getMessages(
  conversationId,
  { page = 1, pageSize = 30 } = {},
) {
  const data = await request(
    `/api/messages/conversations/${conversationId}/?page=${page}&page_size=${pageSize}`,
    { auth: true },
  );

  const rawItems = Array.isArray(data)
    ? data
    : Array.isArray(data?.results)
      ? data.results
      : [];

  const chronological = rawItems.map(normalizeMessage).reverse();

  return {
    messages: chronological,
    count: typeof data?.count === "number" ? data.count : chronological.length,
    hasMore: Boolean(data?.next),
    nextPage: data?.next ? page + 1 : null,
  };
}

export async function sendMessageRest(
  conversationId,
  { content, reply_to_id = null, client_msg_id = null },
) {
  const body = { content };
  if (reply_to_id) body.reply_to_id = reply_to_id;
  if (client_msg_id) body.client_msg_id = client_msg_id;

  const data = await request(`/api/messages/conversations/${conversationId}/`, {
    method: "POST",
    auth: true,
    body,
  });

  return normalizeMessage(data);
}

export async function editMessageRest(messageId, content) {
  const data = await request(`/api/messages/${messageId}/`, {
    method: "PATCH",
    auth: true,
    body: { content },
  });

  return normalizeMessage(data);
}

export async function deleteMessageForMe(messageId) {
  return request(`/api/messages/${messageId}/delete-for-me/`, {
    method: "POST",
    auth: true,
  });
}

export async function deleteMessageForEveryone(messageId) {
  const data = await request(`/api/messages/${messageId}/delete-for-everyone/`, {
    method: "POST",
    auth: true,
  });
  return data ? normalizeMessage(data) : null;
}

export async function markConversationDelivered(conversationId) {
  return request(`/api/messages/conversations/${conversationId}/delivered/`, {
    method: "POST",
    auth: true,
  });
}

export async function markConversationRead(
  conversationId,
  upToMessageId = null,
) {
  const body = upToMessageId ? { up_to_message_id: upToMessageId } : {};
  return request(`/api/messages/conversations/${conversationId}/read/`, {
    method: "POST",
    auth: true,
    body,
  });
}

/**
 * Merges an incoming or confirmed message into a list without duplicates,
 * matching either server `id` or optimistic `client_msg_id`.
 */
export function upsertMessage(list, incoming) {
  if (!incoming) return list;

  const existingIndex = list.findIndex(
    (item) =>
      (incoming.id && item.id === incoming.id) ||
      (incoming.client_msg_id &&
        item.client_msg_id &&
        item.client_msg_id === incoming.client_msg_id),
  );

  if (existingIndex === -1) {
    return [...list, incoming];
  }

  const next = [...list];
  next[existingIndex] = {
    ...next[existingIndex],
    ...incoming,
    optimistic: false,
  };
  return next;
}
