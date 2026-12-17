import { request } from "./api.js";

export function normalizeNotification(raw) {
  if (!raw) return null;
  const data = raw.data && typeof raw.data === "object" ? raw.data : {};

  return {
    id: raw.id,
    title: raw.title || "Notification",
    body: raw.body || raw.message || raw.content || "",
    type: raw.notification_type || raw.type || data.type || "general",
    is_read: Boolean(raw.is_read ?? raw.read),
    data,
    created_at: raw.created_at || new Date().toISOString(),
  };
}

export async function getNotifications({ unreadOnly = false, page = 1 } = {}) {
  const params = new URLSearchParams();
  if (unreadOnly) params.set("unread_only", "true");
  if (page > 1) params.set("page", String(page));

  const query = params.toString();
  const path = `/api/notifications/${query ? `?${query}` : ""}`;
  const res = await request(path, { auth: true });

  const rawItems = Array.isArray(res)
    ? res
    : Array.isArray(res?.results)
      ? res.results
      : [];

  const items = rawItems.map(normalizeNotification);
  const unreadCount =
    typeof res?.unread_count === "number"
      ? res.unread_count
      : items.filter((n) => !n.is_read).length;

  return {
    items,
    unreadCount,
    hasMore: Boolean(res?.next),
  };
}

export async function markNotificationRead(notificationId) {
  return request(`/api/notifications/${notificationId}/read/`, {
    method: "POST",
    auth: true,
  });
}

export async function markAllNotificationsRead() {
  return request("/api/notifications/read-all/", {
    method: "POST",
    auth: true,
  });
}
