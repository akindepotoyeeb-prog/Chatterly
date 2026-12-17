import { API_BASE_URL, WS_URL, getAccessToken, request } from "./api.js";

/**
 * Resolves the WebSocket base origin (e.g., ws://127.0.0.1:8000).
 * Normalizes localhost -> 127.0.0.1 to match Daphne's default IPv4 bind on Windows.
 */
function resolveWsBaseUrl() {
  if (WS_URL) {
    return WS_URL.replace(/\/+$/, "").replace("://localhost:", "://127.0.0.1:");
  }
  if (API_BASE_URL) {
    return API_BASE_URL.replace(/^http/i, "ws").replace(
      "://localhost:",
      "://127.0.0.1:",
    );
  }
  if (typeof window !== "undefined") {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const host =
      window.location.hostname === "localhost"
        ? "127.0.0.1:8000"
        : window.location.host;
    return `${proto}//${host}`;
  }
  return "ws://127.0.0.1:8000";
}

/**
 * Requests a single-use 30-second WebSocket ticket via POST /api/auth/ws-ticket/.
 * Never exposes JWT access or refresh tokens in WebSocket query strings.
 */
export async function fetchWsTicket() {
  if (!getAccessToken()) return null;
  const data = await request("/api/auth/ws-ticket/", {
    method: "POST",
    auth: true,
  });
  return data?.ticket || null;
}

/**
 * Creates a resilient, ticket-authenticated Django Channels WebSocket client
 * with automatic exponential-backoff reconnection and optional heartbeat pings.
 */
export function createManagedSocket({
  path,
  onEvent,
  onStatusChange,
  heartbeatPayload = null,
  heartbeatIntervalMs = 25000,
}) {
  let ws = null;
  let intentionalClose = false;
  let reconnectTimer = null;
  let heartbeatTimer = null;
  let attempt = 0;

  function clearTimers() {
    if (reconnectTimer) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (heartbeatTimer) {
      window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function scheduleReconnect() {
    if (intentionalClose || !getAccessToken()) return;
    const delayMs = Math.min(1000 * Math.pow(2, attempt), 15000);
    attempt += 1;
    onStatusChange?.("reconnecting");
    reconnectTimer = window.setTimeout(() => {
      void connect();
    }, delayMs);
  }

  async function connect() {
    if (intentionalClose || !getAccessToken()) return;
    clearTimers();
    onStatusChange?.("connecting");

    let ticket;
    try {
      ticket = await fetchWsTicket();
    } catch {
      scheduleReconnect();
      return;
    }

    if (intentionalClose || !ticket) {
      if (!intentionalClose) scheduleReconnect();
      return;
    }

    const baseUrl = resolveWsBaseUrl();
    const separator = path.includes("?") ? "&" : "?";
    const fullUrl = `${baseUrl}${path}${separator}ticket=${encodeURIComponent(ticket)}`;

    try {
      ws = new WebSocket(fullUrl);
    } catch {
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      if (intentionalClose) {
        ws.close();
        return;
      }
      attempt = 0;
      onStatusChange?.("open");

      if (heartbeatPayload) {
        heartbeatTimer = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(heartbeatPayload));
          }
        }, heartbeatIntervalMs);
      }
    };

    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data);
        onEvent?.(parsed);
      } catch {
        /* ignore malformed frames */
      }
    };

    ws.onerror = () => {
      onStatusChange?.("error");
    };

    ws.onclose = () => {
      clearTimers();
      onStatusChange?.("closed");
      if (!intentionalClose) {
        scheduleReconnect();
      }
    };
  }

  function disconnect() {
    intentionalClose = true;
    clearTimers();
    if (ws) {
      try {
        ws.close(1000, "Client closed");
      } catch {
        /* ignore */
      }
      ws = null;
    }
  }

  function send(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  return {
    connect,
    disconnect,
    send,
    isOpen: () => ws?.readyState === WebSocket.OPEN,
  };
}
