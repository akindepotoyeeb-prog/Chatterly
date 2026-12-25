/*
 * Central HTTP client for Chatterly's Django REST Framework backend.
 *
 * - Reads VITE_API_BASE_URL from Vite environment variables.
 * - Keeps full JWT tokens separate from the restricted registration VerificationToken.
 * - Automatically refreshes expired access tokens once using a single-flight lock
 *   so concurrent requests never trigger token-rotation race conditions.
 */
export const USE_MOCK = import.meta.env.VITE_USE_MOCK === "true";
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
export const WS_URL = import.meta.env.VITE_WS_URL ?? "";

const ACCESS_KEY = "chatterly_access";
const REFRESH_KEY = "chatterly_refresh";
const VERIFICATION_KEY = "chatterly_verification";
const PENDING_EMAIL_KEY = "chatterly_pending_email";

export class ApiError extends Error {
  constructor(message, status = 0, details = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

export const delay = (ms = 450) => new Promise((resolve) => setTimeout(resolve, ms));

export function notConnected(operation) {
  return new ApiError(`${operation} is not connected to a backend yet.`, 501);
}

/* ---------- Full Session JWT Helpers ---------- */

export function saveTokens({ access, refresh }) {
  if (access) sessionStorage.setItem(ACCESS_KEY, access);
  if (refresh) sessionStorage.setItem(REFRESH_KEY, refresh);
}

export function getAccessToken() {
  return sessionStorage.getItem(ACCESS_KEY);
}

export function getRefreshToken() {
  return sessionStorage.getItem(REFRESH_KEY);
}

export function clearTokens() {
  sessionStorage.removeItem(ACCESS_KEY);
  sessionStorage.removeItem(REFRESH_KEY);
}

/* ---------- Restricted Verification Token Helpers ---------- */

export function saveVerificationSession({ verificationToken, email }) {
  if (verificationToken) {
    sessionStorage.setItem(VERIFICATION_KEY, verificationToken);
  }
  if (email) {
    sessionStorage.setItem(PENDING_EMAIL_KEY, email);
  }
}

export function getVerificationToken() {
  return sessionStorage.getItem(VERIFICATION_KEY);
}

export function getPendingVerificationEmail() {
  return sessionStorage.getItem(PENDING_EMAIL_KEY) || "";
}

export function clearVerificationSession() {
  sessionStorage.removeItem(VERIFICATION_KEY);
  sessionStorage.removeItem(PENDING_EMAIL_KEY);
}

/* ---------- Error Message Extraction ---------- */

function extractErrorMessage(data, fallback = "The request failed.") {
  if (!data) return fallback;
  if (typeof data === "string") return data;
  if (typeof data.error === "string") return data.error;
  if (typeof data.detail === "string") return data.detail;

  if (typeof data === "object") {
    const messages = Object.entries(data).map(([field, errors]) => {
      const text = Array.isArray(errors) ? errors.join(" ") : String(errors);
      return field === "non_field_errors" ? text : `${field}: ${text}`;
    });
    if (messages.length > 0) return messages.join(" ");
  }

  return fallback;
}

/* ---------- Single-Flight Token Refresh ---------- */

let refreshPromise = null;

export async function refreshAccessToken() {
  if (refreshPromise) return refreshPromise;

  const refresh = getRefreshToken();
  if (!refresh) return null;

  refreshPromise = (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/token/refresh/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh }),
      });

      if (!response.ok) {
        clearTokens();
        window.dispatchEvent(new Event("auth:expired"));
        return null;
      }

      const data = await response.json().catch(() => null);
      if (!data?.access) {
        clearTokens();
        window.dispatchEvent(new Event("auth:expired"));
        return null;
      }

      saveTokens({
        access: data.access,
        refresh: data.refresh || refresh,
      });

      return data.access;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

/* ---------- Core Request Wrapper ---------- */

export async function request(
  path,
  { method = "GET", body, headers = {}, auth = false, verificationAuth = false, _retried = false } = {}
) {
  const requestHeaders = { ...headers };
  const isFormData = typeof FormData !== "undefined" && body instanceof FormData;

  if (body !== undefined && !isFormData) {
    requestHeaders["Content-Type"] = "application/json";
  }

  if (verificationAuth) {
    const vToken = getVerificationToken();
    if (vToken) {
      requestHeaders.Authorization = `Bearer ${vToken}`;
    }
  } else if (auth) {
    const token = getAccessToken();
    if (token) {
      requestHeaders.Authorization = `Bearer ${token}`;
    }
  }

  let response;
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 65000);
  const wakeTimerId = window.setTimeout(() => {
    window.dispatchEvent(new CustomEvent("server:waking"));
  }, 3500);

  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: requestHeaders,
      body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
      signal: controller.signal,
    });
    window.dispatchEvent(new CustomEvent("server:awake"));
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new ApiError("Server took too long to respond while waking up. Please try again.");
    }
    throw new ApiError("Could not reach the server. Check your connection or wait a moment for the server to wake up.");
  } finally {
    window.clearTimeout(timeoutId);
    window.clearTimeout(wakeTimerId);
  }


  // Attempt one automatic refresh if an authenticated access token expired
  if (response.status === 401 && auth && !verificationAuth && !_retried && getRefreshToken()) {
    const newAccess = await refreshAccessToken();
    if (newAccess) {
      return request(path, {
        method,
        body,
        headers,
        auth,
        verificationAuth,
        _retried: true,
      });
    }
  }

  const data = response.status === 204 ? null : await response.json().catch(() => null);

  if (!response.ok) {
    const message = extractErrorMessage(data, "The request failed.");
    throw new ApiError(message, response.status, data);
  }

  return data;
}

/* ---------- Media URL Resolver ---------- */

export function resolveMediaUrl(url) {
  if (!url) return null;
  if (
    url.startsWith("http://") ||
    url.startsWith("https://") ||
    url.startsWith("blob:") ||
    url.startsWith("data:")
  ) {
    return url;
  }
  const origin = API_BASE_URL || "http://127.0.0.1:8000";
  return `${origin}${url.startsWith("/") ? "" : "/"}${url}`;
}
