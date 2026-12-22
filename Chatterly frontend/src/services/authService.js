import {
  ApiError,
  request,
  saveTokens,
  getAccessToken,
  getRefreshToken,
  clearTokens,
  saveVerificationSession,
  clearVerificationSession,
} from "./api.js";

import { clearCurrentSessionId, saveCurrentSessionId } from "./securityService.js";
import { clearDecryptedCache } from "../utils/cryptoEngine.js";


export async function getCurrentUser() {
  if (!getAccessToken() && !getRefreshToken()) return null;

  return request("/api/auth/me/", {
    auth: true,
  });
}

export async function signUp(details) {
  const data = await request("/api/auth/register/", {
    method: "POST",
    body: details,
  });

  // Store the restricted verification token and pending email separately.
  // Do NOT save access/refresh tokens here because the user is still unverified.
  saveVerificationSession({
    verificationToken: data?.verification_token,
    email: data?.user?.email || details.email,
  });

  return data;
}

export async function requestVerificationCode({ channel = "email" } = {}) {
  return request("/api/auth/verification/request/", {
    method: "POST",
    verificationAuth: true,
    body: { channel },
  });
}

export async function confirmVerificationCode({ channel = "email", code }) {
  const data = await request("/api/auth/verification/confirm/", {
    method: "POST",
    verificationAuth: true,
    body: { channel, code },
  });

  if (channel === "email") {
    clearVerificationSession();
  }

  return data;
}

export async function signIn({ identifier, password, totp_code = "", recovery_code = "" }) {
  const body = { identifier, password };
  if (totp_code) body.totp_code = totp_code;
  if (recovery_code) body.recovery_code = recovery_code;

  const data = await request("/api/auth/login/", {
    method: "POST",
    body,
  });

  if (data?.requires_2fa) {
    return {
      requires_2fa: true,
      detail: data.detail || "Enter your 6-digit authenticator code or a recovery code.",
    };
  }

  if (!data?.access || !data?.refresh || !data?.user) {
    throw new ApiError("The server returned an incomplete login response.");
  }

  clearVerificationSession();
  saveTokens({
    access: data.access,
    refresh: data.refresh,
  });
  if (data.session_id) {
    saveCurrentSessionId(data.session_id);
  }

  return {
    requires_2fa: false,
    user: data.user,
  };
}

export async function requestPasswordReset({ email }) {
  return request("/api/auth/password/reset/request/", {
    method: "POST",
    body: { email },
  });
}

export async function confirmPasswordReset({ email, code, new_password, confirm_password }) {
  return request("/api/auth/password/reset/confirm/", {
    method: "POST",
    body: { email, code, new_password, confirm_password },
  });
}

export async function changePassword({ current_password, new_password, confirm_password }) {
  return request("/api/auth/password/change/", {
    method: "POST",
    auth: true,
    body: { current_password, new_password, confirm_password },
  });
}

export async function requestEmailChange({ new_email }) {
  return request("/api/auth/email/change/request/", {
    method: "POST",
    auth: true,
    body: { new_email },
  });
}

export async function requestPhoneChange({ new_phone_number }) {
  return request("/api/auth/phone/change/request/", {
    method: "POST",
    auth: true,
    body: { new_phone_number },
  });
}

export async function confirmContactChange({ channel, code }) {
  return request("/api/auth/contact/change/confirm/", {
    method: "POST",
    auth: true,
    body: { channel, code },
  });
}

export async function signOut() {
  const refresh = getRefreshToken();

  try {
    if (refresh && getAccessToken()) {
      await request("/api/auth/logout/", {
        method: "POST",
        auth: true,
        body: { refresh },
      });
    }
  } finally {
    clearTokens();
    clearVerificationSession();
    clearCurrentSessionId();
    clearDecryptedCache();
  }
}

export const forgetPassword = requestPasswordReset;
