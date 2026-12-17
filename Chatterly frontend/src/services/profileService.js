import { request } from "./api.js";

/**
 * Fetch the authenticated user's profile via GET /api/auth/me/.
 */
export async function getMyProfile() {
  return request("/api/auth/me/", {
    auth: true,
  });
}

/**
 * Update the authenticated user's profile via PATCH /api/auth/me/.
 * Automatically uses FormData when a File is included for profile_picture / avatar.
 */
export async function updateProfile(changes) {
  const file =
    changes.profile_picture instanceof File
      ? changes.profile_picture
      : changes.avatar instanceof File
        ? changes.avatar
        : null;

  if (file) {
    const formData = new FormData();
    Object.entries(changes).forEach(([key, value]) => {
      if (value !== undefined && value !== null && !(value instanceof File)) {
        formData.append(key, value);
      }
    });
    formData.append("profile_picture", file);

    return request("/api/auth/me/", {
      method: "PATCH",
      auth: true,
      body: formData,
    });
  }

  const payload = { ...changes };
  delete payload.profile_picture;
  delete payload.avatar;

  return request("/api/auth/me/", {
    method: "PATCH",
    auth: true,
    body: payload,
  });
}

/**
 * Fetch current user's privacy settings via GET /api/auth/privacy/.
 */
export async function getPrivacySettings() {
  return request("/api/auth/privacy/", {
    auth: true,
  });
}

/**
 * Fetch another user's privacy-filtered public profile via GET /api/auth/users/<userId>/.
 */
export async function getPublicProfile(userId) {
  return request(`/api/auth/users/${userId}/`, {
    auth: true,
  });
}

/**
 * Update current user's privacy settings via PATCH /api/auth/privacy/.
 */
export async function updatePrivacySettings(changes) {
  return request("/api/auth/privacy/", {
    method: "PATCH",
    auth: true,
    body: changes,
  });
}
