import {
  API_BASE_URL,
  ApiError,
  getAccessToken,
  getRefreshToken,
  refreshAccessToken,
  request,
} from "./api.js";

import { getAllCachedPlaintexts, getCachedPlaintext } from "../utils/cryptoEngine.js";

export const MAX_CHAT_ATTACHMENTS = 10;
export const MAX_CHAT_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_CHAT_VIDEO_BYTES = 50 * 1024 * 1024;
export const MAX_CHAT_DOCUMENT_BYTES = 25 * 1024 * 1024;
export const MAX_CHAT_VOICE_BYTES = 15 * 1024 * 1024;

export const ALLOWED_CHAT_REACTION_EMOJIS = [
  "❤️",
  "😂",
  "😮",
  "😢",
  "👏",
  "🔥",
  "👍",
  "👎",
  "😍",
  "🎉",
  "🙏",
];

export const MESSAGE_TYPE_LABELS = {
  image: "Photo",
  video: "Video",
  document: "Document",
  voice: "Voice note",
  system: "System message",
};

export function normalizeAttachment(raw) {
  if (!raw) return null;
  return {
    id: String(raw.id),
    attachment_type: raw.attachment_type || "document",
    attachmentType: raw.attachment_type || "document",
    file: raw.file || null,
    download_url: raw.download_url || null,
    downloadUrl: raw.download_url || "",
    file_name: raw.file_name || "Attachment",
    fileName: raw.file_name || "Attachment",
    file_size: Number(raw.file_size ?? 0),
    fileSize: Number(raw.file_size ?? 0),
    mime_type: raw.mime_type || "application/octet-stream",
    mimeType: raw.mime_type || "application/octet-stream",
    width: raw.width ?? null,
    height: raw.height ?? null,
    duration_seconds: raw.duration_seconds ?? null,
    durationSeconds: raw.duration_seconds ?? null,
    waveform: Array.isArray(raw.waveform) ? raw.waveform : [],
    isEncrypted: Boolean(raw.is_encrypted),
    isViewOnce: Boolean(raw.is_view_once),
    isViewed: Boolean(raw.is_viewed),
  };
}

export function normalizeMessage(raw) {
  if (!raw) return null;

  const sender =
    raw.sender && typeof raw.sender === "object"
      ? raw.sender
      : raw.sender_id
        ? {
            id: raw.sender_id,
            username: raw.sender_username || "",
            first_name: raw.sender_first_name || "",
            last_name: raw.sender_last_name || "",
          }
        : null;

  const senderName = sender
    ? `${sender.first_name || ""} ${sender.last_name || ""}`.trim() ||
      sender.username ||
      "Member"
    : "Chatterly";

  const isEncrypted = Boolean(raw.is_encrypted);
  const cachedPlain = isEncrypted ? getCachedPlaintext(raw.id) : null;
  const resolvedText = cachedPlain ?? (raw.content || "");

  const replyObj =
    raw.reply_to && typeof raw.reply_to === "object" ? raw.reply_to : null;
  const replySender =
    replyObj?.sender && typeof replyObj.sender === "object"
      ? replyObj.sender
      : null;

  const meta =
    raw.metadata && typeof raw.metadata === "object" ? raw.metadata : {};

  return {
    id: String(raw.id),
    conversation_id: String(raw.conversation_id || raw.conversation || ""),
    client_msg_id: raw.client_msg_id ? String(raw.client_msg_id) : null,
    sender,
    sender_id: sender?.id ?? raw.sender_id ?? null,
    sender_name: senderName,
    sender_avatar: sender?.profile_picture || sender?.avatar || null,
    message_type: raw.message_type || "text",
    content: resolvedText,
    is_encrypted: isEncrypted,
    isEncrypted,
    encryption_version: Number(raw.encryption_version || 0),
    sender_device_id: raw.sender_device_id ? String(raw.sender_device_id) : null,
    encrypted_payload: raw.encrypted_payload || {},
    encryptedPayload: raw.encrypted_payload || {},
    expires_at: raw.expires_at || null,
    attachments: Array.isArray(raw.attachments)
      ? raw.attachments.map(normalizeAttachment)
      : [],
    reactions: Array.isArray(raw.reactions) ? raw.reactions : [],
    is_pinned: Boolean(raw.is_pinned),
    reply_to: replyObj
      ? {
          id: String(replyObj.id),
          content:
            (replyObj.is_encrypted ? getCachedPlaintext(replyObj.id) : null) ??
            (replyObj.content || ""),
          sender_name: replySender
            ? `${replySender.first_name || ""} ${replySender.last_name || ""}`.trim() ||
              replySender.username
            : replyObj.sender_username || "Member",
          is_deleted: Boolean(
            replyObj.is_deleted || replyObj.deleted_for_everyone_at,
          ),
        }
      : null,
    status_reply: meta.status_reply || null,
    forwarded: Boolean(meta.forwarded),
    forwarded_from: meta.forwarded_from || null,
    metadata: meta,
    status: raw.delivery_status || raw.status || "sent",
    is_edited: Boolean(raw.edited_at),
    edited_at: raw.edited_at || null,
    is_deleted: Boolean(raw.is_deleted || raw.deleted_for_everyone_at),
    created_at: raw.created_at || new Date().toISOString(),
    optimistic: Boolean(raw.optimistic),
  };
}

export function upsertMessage(list, incoming) {
  if (!incoming) return list;

  const byIdIdx = incoming.id
    ? list.findIndex((m) => m.id === incoming.id)
    : -1;
  if (byIdIdx !== -1) {
    const next = [...list];
    next[byIdIdx] = { ...next[byIdIdx], ...incoming, optimistic: false };
    return next;
  }

  if (incoming.client_msg_id) {
    const byClientIdx = list.findIndex(
      (m) => m.client_msg_id && m.client_msg_id === incoming.client_msg_id,
    );
    if (byClientIdx !== -1) {
      const next = [...list];
      next[byClientIdx] = { ...incoming, optimistic: false };
      return next;
    }
  }

  return [...list, incoming];
}

export async function getMessages(
  conversationId,
  { page = 1, pageSize = 30 } = {},
) {
  const params = new URLSearchParams();
  if (page > 1) params.set("page", String(page));
  if (pageSize !== 30) params.set("page_size", String(pageSize));
  const query = params.toString();

  const data = await request(
    `/api/messages/conversations/${conversationId}/${query ? `?${query}` : ""}`,
    { auth: true },
  );

  const rawResults = Array.isArray(data)
    ? data
    : Array.isArray(data?.results)
      ? data.results
      : [];

  const normalized = rawResults.map(normalizeMessage).reverse();

  return {
    messages: normalized,
    hasMore: Boolean(data?.next),
    nextPage: data?.next ? page + 1 : null,
    count: typeof data?.count === "number" ? data.count : normalized.length,
  };
}

export async function sendMessageRest(
  conversationId,
  {
    content = "",
    reply_to_id = null,
    client_msg_id = null,
    is_encrypted = false,
    encryption_version = 0,
    sender_device_id = null,
    encrypted_payload = null,
  },
) {
  const body = { content };
  if (reply_to_id) body.reply_to_id = reply_to_id;
  if (client_msg_id) body.client_msg_id = client_msg_id;
  if (is_encrypted) {
    body.is_encrypted = true;
    body.encryption_version = encryption_version || 1;
    if (sender_device_id) body.sender_device_id = sender_device_id;
    body.encrypted_payload = encrypted_payload || {};
  }

  const data = await request(`/api/messages/conversations/${conversationId}/`, {
    method: "POST",
    auth: true,
    body,
  });
  return normalizeMessage(data);
}

export function uploadAttachmentMessage(
  conversationId,
  {
    files = [],
    content = "",
    attachment_type = "",
    reply_to_id = null,
    client_msg_id = null,
    duration_seconds = null,
    waveform = null,
    is_encrypted = false,
    is_view_once = false,
    encryption_version = 0,
    sender_device_id = null,
    encrypted_payload = null,
    onProgress = null,
    onCancelReady = null,
  },
) {
  function attemptUpload(tokenOverride = null, retried = false) {
    return new Promise((resolve, reject) => {
      const formData = new FormData();
      files.forEach((f) => formData.append("files", f));
      if (content) formData.append("content", content);
      if (attachment_type) formData.append("attachment_type", attachment_type);
      if (reply_to_id) formData.append("reply_to_id", reply_to_id);
      if (client_msg_id) formData.append("client_msg_id", client_msg_id);
      if (duration_seconds !== null && duration_seconds !== undefined) {
        formData.append("duration_seconds", String(duration_seconds));
      }
      if (Array.isArray(waveform) && waveform.length > 0) {
        formData.append("waveform", JSON.stringify(waveform));
      }
      if (is_encrypted) {
        formData.append("is_encrypted", "true");
        formData.append("encryption_version", String(encryption_version || 1));
        if (sender_device_id) {
          formData.append("sender_device_id", String(sender_device_id));
        }
        if (encrypted_payload) {
          formData.append("encrypted_payload", JSON.stringify(encrypted_payload));
        }
      }
      if (is_view_once) {
        formData.append("is_view_once", "true");
      }

      const xhr = new XMLHttpRequest();
      xhr.open(
        "POST",
        `${API_BASE_URL}/api/messages/conversations/${conversationId}/attachments/`,
      );

      const token = tokenOverride || getAccessToken();
      if (token) {
        xhr.setRequestHeader("Authorization", `Bearer ${token}`);
      }

      if (typeof onCancelReady === "function") {
        onCancelReady(() => xhr.abort());
      }

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && typeof onProgress === "function") {
          const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
          onProgress(pct);
        }
      };

      xhr.onload = async () => {
        if (xhr.status === 401 && !retried && getRefreshToken()) {
          const freshToken = await refreshAccessToken();
          if (freshToken) {
            try {
              const retryRes = await attemptUpload(freshToken, true);
              resolve(retryRes);
            } catch (retryErr) {
              reject(retryErr);
            }
            return;
          }
        }

        let parsed;
        try {
          parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          parsed = null;
        }

        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(normalizeMessage(parsed));
          return;
        }

        const msg =
          parsed?.detail ||
          parsed?.error ||
          (parsed && typeof parsed === "object"
            ? Object.values(parsed).flat().join(" ")
            : null) ||
          "Attachment upload failed.";
        reject(new ApiError(msg, xhr.status, parsed));
      };

      xhr.onerror = () => {
        reject(
          new ApiError("Could not reach the server. Check your connection and try again."),
        );
      };

      xhr.onabort = () => {
        reject(new ApiError("Upload cancelled.", 0));
      };
      xhr.send(formData);
    });
  }

  return attemptUpload();
}


export async function fetchAuthorizedAttachmentBlob(
  attachmentId,
  { inline = true } = {},
) {
  const token = getAccessToken();
  const query = inline ? "?inline=true" : "";
  const response = await fetch(
    `${API_BASE_URL}/api/messages/attachments/${attachmentId}/download/${query}`,
    {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    },
  );
  if (!response.ok) {
    throw new ApiError("Could not download attachment.", response.status);
  }
  return response.blob();
}

export async function downloadAuthorizedAttachment(
  attachmentId,
  fileName = "attachment",
) {
  const blob = await fetchAuthorizedAttachmentBlob(attachmentId, {
    inline: false,
  });
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = blobUrl;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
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
  return normalizeMessage(data);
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
  return request(`/api/messages/conversations/${conversationId}/read/`, {
    method: "POST",
    auth: true,
    body: upToMessageId ? { up_to_message_id: upToMessageId } : {},
  });
}

export async function reactToMessageRest(messageId, emoji) {
  const data = await request(`/api/messages/${messageId}/reactions/`, {
    method: "POST",
    auth: true,
    body: { emoji },
  });
  return normalizeMessage(data);
}

export async function removeMessageReactionRest(messageId) {
  const data = await request(`/api/messages/${messageId}/reactions/`, {
    method: "DELETE",
    auth: true,
  });
  return normalizeMessage(data);
}

export async function forwardMessageRest(messageId, conversationIds) {
  const data = await request(`/api/messages/${messageId}/forward/`, {
    method: "POST",
    auth: true,
    body: { conversation_ids: conversationIds },
  });
  const results = Array.isArray(data?.results)
    ? data.results.map(normalizeMessage)
    : [];
  return {
    results,
    count: typeof data?.count === "number" ? data.count : results.length,
  };
}

export async function getPinnedMessages(conversationId) {
  const data = await request(`/api/messages/conversations/${conversationId}/pins/`, {
    auth: true,
  });
  const raw = Array.isArray(data?.results) ? data.results : [];
  return {
    results: raw.map((p) => ({
      id: p.id,
      conversation_id: p.conversation_id,
      pinned_at: p.pinned_at,
      pinned_by: p.pinned_by || null,
      message: normalizeMessage(p.message),
    })),
    count: typeof data?.count === "number" ? data.count : raw.length,
  };
}

export async function pinMessageRest(conversationId, messageId) {
  return request(`/api/messages/conversations/${conversationId}/pins/`, {
    method: "POST",
    auth: true,
    body: { message_id: messageId },
  });
}

export async function unpinMessageRest(conversationId, messageId) {
  return request(
    `/api/messages/conversations/${conversationId}/pins/${messageId}/`,
    {
      method: "DELETE",
      auth: true,
    },
  );
}

export async function searchMessagesRest({
  q = "",
  conversationId = null,
  messageType = "",
  hasAttachment = null,
  page = 1,
} = {}) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (conversationId) params.set("conversation_id", conversationId);
  if (messageType) params.set("message_type", messageType);
  if (hasAttachment !== null) {
    params.set("has_attachment", hasAttachment ? "true" : "false");
  }
  if (page > 1) params.set("page", String(page));

  const query = params.toString();
  const data = await request(
    `/api/messages/search/${query ? `?${query}` : ""}`,
    { auth: true },
  );
  const serverResults = Array.isArray(data?.results)
    ? data.results.map(normalizeMessage)
    : [];

  // Client-side search across locally decrypted E2EE messages without sending plaintext to server
  const needle = (q || "").trim().toLowerCase();
  const seenIds = new Set(serverResults.map((m) => m.id));
  const localMatches = [];
  if (needle && page === 1 && !messageType) {
    for (const [msgId, plainText] of getAllCachedPlaintexts()) {
      if (seenIds.has(msgId)) continue;
      if (!plainText.toLowerCase().includes(needle)) continue;
      localMatches.push({
        id: msgId,
        conversation_id: conversationId || "",
        sender_name: "Encrypted message",
        message_type: "text",
        content: plainText,
        is_encrypted: true,
        attachments: [],
        created_at: new Date().toISOString(),
      });
    }
  }

  const results = [...localMatches, ...serverResults];
  return {
    results,
    count: results.length,
    hasMore: Boolean(data?.next),
    nextPage: data?.next ? page + 1 : null,
  };
}

export async function getConversationMediaGallery(
  conversationId,
  { type = "", page = 1 } = {},
) {
  const params = new URLSearchParams();
  if (type) params.set("type", type);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();

  const data = await request(
    `/api/messages/conversations/${conversationId}/media/${query ? `?${query}` : ""}`,
    { auth: true },
  );
  const results = Array.isArray(data?.results)
    ? data.results.map((item) => ({
        ...normalizeAttachment(item),
        message_id: item.message_id,
        conversation_id: item.conversation_id,
        caption: item.caption || "",
        sender: item.sender || null,
        created_at: item.created_at,
      }))
    : [];
  return {
    results,
    count: typeof data?.count === "number" ? data.count : results.length,
    hasMore: Boolean(data?.next),
    nextPage: data?.next ? page + 1 : null,
  };
}

