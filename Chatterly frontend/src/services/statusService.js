import { API_BASE_URL, ApiError, getAccessToken, request } from "./api.js";

export const MAX_STATUS_TEXT_LENGTH = 700;
export const MAX_STATUS_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_STATUS_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
];
export const ALLOWED_VIDEO_MIME_TYPES = [
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "video/x-m4v",
];

export const ALLOWED_STATUS_REACTION_EMOJIS = [
  "❤️",
  "😂",
  "😮",
  "😢",
  "👏",
  "🔥",
  "👍",
  "😍",
  "🎉",
  "🙏",
];

export const STATUS_BG_COLORS = [
  "#0f172a",
  "#4f46e5",
  "#0e7490",
  "#047857",
  "#b45309",
  "#be185d",
  "#6d28d9",
  "#1e293b",
];

export const STATUS_FONT_STYLES = [
  { id: "sans", label: "Clean" },
  { id: "serif", label: "Classic" },
  { id: "mono", label: "Mono" },
  { id: "display", label: "Bold" },
];

export function normalizeStatusOwner(raw) {
  if (!raw) return null;
  const fullName = `${raw.first_name || ""} ${raw.last_name || ""}`.trim();
  return {
    id: raw.id,
    username: raw.username || "",
    first_name: raw.first_name || "",
    last_name: raw.last_name || "",
    displayName: fullName || raw.username || "Chatterly User",
    profile_picture: raw.profile_picture || null,
  };
}

export function normalizeStatus(raw) {
  if (!raw) return null;
  return {
    id: raw.id,
    owner: normalizeStatusOwner(raw.owner),
    is_own: Boolean(raw.is_own),
    status_type: raw.status_type || "text",
    text_content: raw.text_content || "",
    background_color: raw.background_color || "#0f172a",
    font_style: raw.font_style || "sans",
    media_url: raw.media_url || null,
    media_metadata: raw.media_metadata || {},
    privacy_type: raw.privacy_type || "my_friends",
    audience: raw.audience || null,
    has_viewed: Boolean(raw.has_viewed),
    views_count: typeof raw.views_count === "number" ? raw.views_count : null,
    my_reaction: raw.my_reaction || null,
    reaction_summary: Array.isArray(raw.reaction_summary)
      ? raw.reaction_summary
      : [],
    created_at: raw.created_at || null,
    expires_at: raw.expires_at || null,
  };
}

export function normalizeStatusGroup(raw) {
  if (!raw) return null;
  const statuses = Array.isArray(raw.statuses)
    ? raw.statuses.map(normalizeStatus)
    : [];
  const unviewedCount =
    typeof raw.unviewed_count === "number"
      ? raw.unviewed_count
      : statuses.filter((s) => !s.has_viewed).length;

  return {
    user: normalizeStatusOwner(raw.user),
    is_muted: Boolean(raw.is_muted),
    statuses,
    total_count:
      typeof raw.total_count === "number" ? raw.total_count : statuses.length,
    unviewed_count: unviewedCount,
    has_unviewed: Boolean(raw.has_unviewed ?? unviewedCount > 0),
    latest_created_at:
      raw.latest_created_at ||
      statuses[statuses.length - 1]?.created_at ||
      null,
  };
}

export async function getStatusFeed({ includeMuted = false } = {}) {
  const query = includeMuted ? "?include_muted=true" : "";
  const data = await request(`/api/statuses/feed/${query}`, { auth: true });
  const results = Array.isArray(data?.results)
    ? data.results.map(normalizeStatusGroup)
    : [];
  return {
    results,
    count: typeof data?.count === "number" ? data.count : results.length,
  };
}

export async function getMyStatuses() {
  const data = await request("/api/statuses/me/", { auth: true });
  const results = Array.isArray(data?.results)
    ? data.results.map(normalizeStatus)
    : [];
  return {
    results,
    count: typeof data?.count === "number" ? data.count : results.length,
  };
}

export async function getUserStatuses(userId) {
  const data = await request(`/api/statuses/users/${userId}/`, { auth: true });
  const results = Array.isArray(data?.results)
    ? data.results.map(normalizeStatus)
    : [];
  return {
    user: normalizeStatusOwner(data?.user),
    results,
    count: typeof data?.count === "number" ? data.count : results.length,
  };
}

export async function getStatusDetail(statusId) {
  const data = await request(`/api/statuses/${statusId}/`, { auth: true });
  return normalizeStatus(data);
}

/**
 * Create a text, image, or video status.
 * Uses XMLHttpRequest when uploading media with an `onProgress` callback
 * so users see real-time upload progress.
 */
export async function createStatus({
  status_type = "text",
  text_content = "",
  background_color = "#0f172a",
  font_style = "sans",
  media_file = null,
  privacy_type = "my_friends",
  excluded_user_ids = [],
  included_user_ids = [],
  onProgress = null,
}) {
  if (status_type === "text" || !(media_file instanceof File)) {
    const data = await request("/api/statuses/", {
      method: "POST",
      auth: true,
      body: {
        status_type,
        text_content,
        background_color,
        font_style,
        privacy_type,
        excluded_user_ids,
        included_user_ids,
      },
    });
    return normalizeStatus(data);
  }

  const formData = new FormData();
  formData.append("status_type", status_type);
  if (text_content) formData.append("text_content", text_content);
  formData.append("privacy_type", privacy_type);
  excluded_user_ids.forEach((id) =>
    formData.append("excluded_user_ids", String(id)),
  );
  included_user_ids.forEach((id) =>
    formData.append("included_user_ids", String(id)),
  );
  formData.append("media_file", media_file);

  if (typeof onProgress !== "function") {
    const data = await request("/api/statuses/", {
      method: "POST",
      auth: true,
      body: formData,
    });
    return normalizeStatus(data);
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE_URL}/api/statuses/`);

    const token = getAccessToken();
    if (token) {
      xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      let parsed;
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        parsed = null;
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(normalizeStatus(parsed));
        return;
      }

      const msg =
        parsed?.detail ||
        parsed?.error ||
        (parsed && typeof parsed === "object"
          ? Object.values(parsed).flat().join(" ")
          : null) ||
        "Status upload failed.";
      reject(new ApiError(msg, xhr.status, parsed));
    };

    xhr.onerror = () => {
      reject(
        new ApiError("Could not reach the server. Check that Django is running."),
      );
    };

    xhr.send(formData);
  });
}

export async function updateStatusAudience(
  statusId,
  { privacy_type, excluded_user_ids = [], included_user_ids = [] },
) {
  const data = await request(`/api/statuses/${statusId}/`, {
    method: "PATCH",
    auth: true,
    body: {
      privacy_type,
      excluded_user_ids,
      included_user_ids,
    },
  });
  return normalizeStatus(data);
}

export async function deleteStatus(statusId) {
  return request(`/api/statuses/${statusId}/`, {
    method: "DELETE",
    auth: true,
  });
}

export async function recordStatusView(statusId) {
  const data = await request(`/api/statuses/${statusId}/view/`, {
    method: "POST",
    auth: true,
    body: {},
  });
  return {
    recorded: Boolean(data?.recorded),
    status: normalizeStatus(data?.status),
  };
}

export async function getStatusViewers(statusId) {
  const data = await request(`/api/statuses/${statusId}/viewers/`, {
    auth: true,
  });
  const results = Array.isArray(data?.results)
    ? data.results.map((item) => ({
        viewer: normalizeStatusOwner(item.viewer),
        viewed_at: item.viewed_at,
      }))
    : [];
  return {
    results,
    count: typeof data?.count === "number" ? data.count : results.length,
  };
}

export async function reactToStatus(statusId, emoji) {
  const data = await request(`/api/statuses/${statusId}/react/`, {
    method: "POST",
    auth: true,
    body: { emoji },
  });
  return normalizeStatus(data);
}

export async function removeStatusReaction(statusId) {
  const data = await request(`/api/statuses/${statusId}/react/`, {
    method: "DELETE",
    auth: true,
  });
  return normalizeStatus(data);
}

export async function replyToStatus(statusId, { content, client_msg_id = null }) {
  const body = { content };
  if (client_msg_id) body.client_msg_id = client_msg_id;
  return request(`/api/statuses/${statusId}/reply/`, {
    method: "POST",
    auth: true,
    body,
  });
}

export async function getMutedStatusUsers() {
  const data = await request("/api/statuses/muted/", { auth: true });
  const results = Array.isArray(data?.results)
    ? data.results.map((item) => ({
        id: item.id,
        user: normalizeStatusOwner(item.user),
        created_at: item.created_at,
      }))
    : [];
  return {
    results,
    count: typeof data?.count === "number" ? data.count : results.length,
  };
}

export async function muteUserStatuses(userId) {
  return request(`/api/statuses/users/${userId}/mute/`, {
    method: "POST",
    auth: true,
  });
}

export async function unmuteUserStatuses(userId) {
  return request(`/api/statuses/users/${userId}/mute/`, {
    method: "DELETE",
    auth: true,
  });
}
