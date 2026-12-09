import { request } from "./api.js";

/**
 * Update the authenticated user's profile via PATCH /api/auth/me/.
 * Automatically uses FormData when a profile_picture File is included.
 */
export async function updateProfile(changes) {
  const hasFile = changes.profile_picture instanceof File;

  if (hasFile) {
    const formData = new FormData();
    Object.entries(changes).forEach(([key, value]) => {
      if (value !== undefined && value !== null) {
        formData.append(key, value);
      }
    });

    return request("/api/auth/me/", {
      method: "PATCH",
      auth: true,
      body: formData,
    });
  }

  const payload = { ...changes };
  delete payload.profile_picture;

  return request("/api/auth/me/", {
    method: "PATCH",
    auth: true,
    body: payload,
  });
}
