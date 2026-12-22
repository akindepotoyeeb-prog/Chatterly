import { request } from "./api.js";

const SESSION_ID_KEY = "chatterly_session_id";

export function saveCurrentSessionId(sessionId) {
  if (sessionId) {
    sessionStorage.setItem(SESSION_ID_KEY, String(sessionId));
  }
}

export function getCurrentSessionId() {
  return sessionStorage.getItem(SESSION_ID_KEY) || "";
}

export function clearCurrentSessionId() {
  sessionStorage.removeItem(SESSION_ID_KEY);
}

export async function getCryptoDevices() {
  const data = await request("/api/security/devices/", { auth: true });
  return Array.isArray(data?.results) ? data.results : [];
}

export async function registerCryptoDeviceRest(payload) {
  return request("/api/security/devices/", {
    method: "POST",
    auth: true,
    body: payload,
  });
}

export async function revokeCryptoDeviceRest(deviceId) {
  return request(`/api/security/devices/${deviceId}/`, {
    method: "DELETE",
    auth: true,
  });
}

export async function replenishPreKeysRest(deviceId, payload) {
  return request(`/api/security/devices/${deviceId}/prekeys/`, {
    method: "POST",
    auth: true,
    body: payload,
  });
}

export async function getUserKeyBundlesRest(userId) {
  const data = await request(`/api/security/keys/${userId}/`, { auth: true });
  return Array.isArray(data?.devices) ? data.devices : [];
}

export async function getActiveSessionsRest() {
  const data = await request("/api/security/sessions/", { auth: true });
  return Array.isArray(data?.results) ? data.results : [];
}

export async function revokeSessionRest(sessionId) {
  return request(`/api/security/sessions/${sessionId}/revoke/`, {
    method: "POST",
    auth: true,
  });
}

export async function revokeOtherSessionsRest(keepSessionId = null) {
  return request("/api/security/sessions/revoke-others/", {
    method: "POST",
    auth: true,
    body: keepSessionId ? { keep_session_id: keepSessionId } : {},
  });
}

export async function getTwoFactorStatusRest() {
  return request("/api/security/2fa/", { auth: true });
}

export async function setupTwoFactorRest() {
  return request("/api/security/2fa/setup/", {
    method: "POST",
    auth: true,
  });
}

export async function enableTwoFactorRest(code) {
  return request("/api/security/2fa/enable/", {
    method: "POST",
    auth: true,
    body: { code },
  });
}

export async function disableTwoFactorRest(password) {
  return request("/api/security/2fa/disable/", {
    method: "POST",
    auth: true,
    body: { password },
  });
}

export async function regenerateRecoveryCodesRest(password) {
  return request("/api/security/2fa/recovery-codes/", {
    method: "POST",
    auth: true,
    body: { password },
  });
}

export async function getSecurityActivityRest(page = 1) {
  const query = page > 1 ? `?page=${page}` : "";
  const data = await request(`/api/security/activity/${query}`, { auth: true });
  const results = Array.isArray(data?.results) ? data.results : [];
  return {
    results,
    count: typeof data?.count === "number" ? data.count : results.length,
    hasMore: Boolean(data?.next),
    nextPage: data?.next ? page + 1 : null,
  };
}

export async function submitAbuseReportRest({
  reportedUserId = null,
  reportedMessageId = null,
  category,
  description = "",
}) {
  return request("/api/security/reports/", {
    method: "POST",
    auth: true,
    body: {
      ...(reportedUserId ? { reported_user_id: reportedUserId } : {}),
      ...(reportedMessageId ? { reported_message_id: reportedMessageId } : {}),
      category,
      description,
    },
  });
}
