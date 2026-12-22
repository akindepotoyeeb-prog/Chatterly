import { request } from "./api.js";
import { normalizeUser } from "./friendService.js";

export function normalizeCallParticipant(raw) {
  if (!raw) return null;
  return {
    user: normalizeUser(raw.user),
    role: raw.role || "participant",
    status: raw.status || "invited",
    joined_at: raw.joined_at || null,
    left_at: raw.left_at || null,
    is_muted: Boolean(raw.is_muted),
    is_camera_on: Boolean(raw.is_camera_on),
    is_screen_sharing: Boolean(raw.is_screen_sharing),
  };
}

export function normalizeCallSession(raw) {
  if (!raw) return null;
  const participants = Array.isArray(raw.participants)
    ? raw.participants.map(normalizeCallParticipant)
    : [];

  return {
    id: raw.id,
    conversation_id: raw.conversation_id,
    conversation_title: raw.conversation_title || "Call",
    initiator: normalizeUser(raw.initiator),
    call_type: raw.call_type || "voice",
    call_scope: raw.call_scope || "direct",
    status: raw.status || "ringing",
    sfu_room_name: raw.sfu_room_name || "",
    started_at: raw.started_at || null,
    answered_at: raw.answered_at || null,
    ended_at: raw.ended_at || null,
    end_reason: raw.end_reason || "",
    duration_seconds: Number(raw.duration_seconds ?? 0),
    participants,
    connection: raw.connection || null,
    created_at: raw.created_at || null,
  };
}

export async function getIceServersConfig() {
  return request("/api/calls/ice-servers/", { auth: true });
}

export async function initiateCallRest({ conversationId, callType = "voice" }) {
  const data = await request("/api/calls/initiate/", {
    method: "POST",
    auth: true,
    body: {
      conversation_id: conversationId,
      call_type: callType,
    },
  });
  return normalizeCallSession(data);
}

export async function getActiveCalls({ conversationId = null } = {}) {
  const query = conversationId
    ? `?conversation_id=${encodeURIComponent(conversationId)}`
    : "";
  const data = await request(`/api/calls/active/${query}`, { auth: true });
  const results = Array.isArray(data?.results)
    ? data.results.map(normalizeCallSession)
    : [];
  return {
    results,
    count: typeof data?.count === "number" ? data.count : results.length,
  };
}

export async function getCallDetail(callId) {
  const data = await request(`/api/calls/${callId}/`, { auth: true });
  return normalizeCallSession(data);
}

export async function acceptCallRest(callId) {
  const data = await request(`/api/calls/${callId}/accept/`, {
    method: "POST",
    auth: true,
  });
  return normalizeCallSession(data);
}

export async function rejectCallRest(callId) {
  const data = await request(`/api/calls/${callId}/reject/`, {
    method: "POST",
    auth: true,
  });
  return normalizeCallSession(data);
}

export async function cancelCallRest(callId) {
  const data = await request(`/api/calls/${callId}/cancel/`, {
    method: "POST",
    auth: true,
  });
  return normalizeCallSession(data);
}

export async function endCallRest(callId) {
  const data = await request(`/api/calls/${callId}/end/`, {
    method: "POST",
    auth: true,
  });
  return normalizeCallSession(data);
}

export async function joinGroupCallRest(callId) {
  const data = await request(`/api/calls/${callId}/join/`, {
    method: "POST",
    auth: true,
  });
  return normalizeCallSession(data);
}

export async function leaveGroupCallRest(callId) {
  const data = await request(`/api/calls/${callId}/leave/`, {
    method: "POST",
    auth: true,
  });
  return normalizeCallSession(data);
}

export async function getCallHistory({
  filter = "all",
  callType = "",
  page = 1,
} = {}) {
  const params = new URLSearchParams();
  if (filter && filter !== "all") params.set("filter", filter);
  if (callType) params.set("call_type", callType);
  if (page > 1) params.set("page", String(page));

  const query = params.toString();
  const data = await request(
    `/api/calls/history/${query ? `?${query}` : ""}`,
    { auth: true },
  );
  const rawItems = Array.isArray(data?.results) ? data.results : [];
  const results = rawItems.map((item) => ({
    id: item.id,
    direction: item.direction || "incoming",
    my_status: item.my_status || "invited",
    joined_at: item.joined_at || null,
    left_at: item.left_at || null,
    created_at: item.created_at || null,
    call: normalizeCallSession(item.call),
  }));

  return {
    results,
    count: typeof data?.count === "number" ? data.count : results.length,
    hasMore: Boolean(data?.next),
    nextPage: data?.next ? page + 1 : null,
  };
}
