import { useState } from "react";
import {
  Camera,
  CheckCircle2,
  Mail,
  Phone,
  Save,
  Send,
  ShieldAlert,
  UserRound,
} from "lucide-react";
import WorkspacePage from "./WorkspacePage.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { updateProfile } from "../services/profileService.js";
import {
  confirmContactChange,
  requestEmailChange,
  requestPhoneChange,
} from "../services/authService.js";

function ProfileFormContent({ user, setUser, refreshUser }) {
  const toast = useToast();

  // Profile fields
  const [firstName, setFirstName] = useState(user?.first_name || "");
  const [lastName, setLastName] = useState(user?.last_name || "");
  const [username, setUsername] = useState(user?.username || "");
  const [about, setAbout] = useState(user?.about || "");
  const [bio, setBio] = useState(user?.bio || "");
  const [avatarFile, setAvatarFile] = useState(null);
  const [avatarPreview, setAvatarPreview] = useState(
    user?.profile_picture || "",
  );
  const [savingProfile, setSavingProfile] = useState(false);

  // Optional Phone Add / Change + OTP state
  const [newPhone, setNewPhone] = useState("");
  const [phoneOtpStep, setPhoneOtpStep] = useState(false);
  const [phoneCode, setPhoneCode] = useState("");
  const [phoneBusy, setPhoneBusy] = useState(false);

  // Email Change + OTP state
  const [newEmail, setNewEmail] = useState("");
  const [emailOtpStep, setEmailOtpStep] = useState(false);
  const [emailCode, setEmailCode] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);

  const displayName =
    `${firstName} ${lastName}`.trim() || username || "Chatterly User";

  function handleAvatarChange(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
  }

  async function handleSaveProfile(event) {
    event.preventDefault();
    if (savingProfile) return;

    if (!firstName.trim() || !lastName.trim() || !username.trim()) {
      toast.showToast(
        "First name, last name, and username are required.",
        "error",
      );
      return;
    }

    setSavingProfile(true);
    try {
      const updated = await updateProfile({
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        username: username.trim(),
        about: about.trim(),
        bio: bio.trim(),
        ...(avatarFile ? { profile_picture: avatarFile } : {}),
      });

      setUser(updated);
      setAvatarFile(null);
      if (updated?.profile_picture) {
        setAvatarPreview(updated.profile_picture);
      }
      toast.showToast("Profile updated successfully.", "success");
    } catch (err) {
      toast.showToast(err?.message || "Could not update profile.", "error");
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleRequestPhoneOtp(event) {
    event.preventDefault();
    if (phoneBusy) return;

    const trimmed = newPhone.trim();
    if (!trimmed) {
      toast.showToast("Enter a phone number to verify.", "error");
      return;
    }

    setPhoneBusy(true);
    try {
      const res = await requestPhoneChange({ new_phone_number: trimmed });
      setPhoneOtpStep(true);
      setPhoneCode("");
      toast.showToast(
        res?.detail || "A 6-digit verification code was sent to your phone.",
        "success",
      );
    } catch (err) {
      toast.showToast(
        err?.message || "Could not send phone verification code.",
        "error",
      );
    } finally {
      setPhoneBusy(false);
    }
  }

  async function handleConfirmPhoneOtp(event) {
    event.preventDefault();
    if (phoneBusy) return;

    const cleanCode = phoneCode.replace(/\D/g, "");
    if (cleanCode.length !== 6) {
      toast.showToast("Enter the 6-digit SMS verification code.", "error");
      return;
    }

    setPhoneBusy(true);
    try {
      const res = await confirmContactChange({
        channel: "sms",
        code: cleanCode,
      });
      await refreshUser();
      setPhoneOtpStep(false);
      setNewPhone("");
      setPhoneCode("");
      toast.showToast(
        res?.detail || "Phone number verified and updated.",
        "success",
      );
    } catch (err) {
      toast.showToast(
        err?.message || "Invalid or expired SMS verification code.",
        "error",
      );
    } finally {
      setPhoneBusy(false);
    }
  }

  async function handleRequestEmailOtp(event) {
    event.preventDefault();
    if (emailBusy) return;

    const trimmed = newEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      toast.showToast("Enter a valid email address.", "error");
      return;
    }

    setEmailBusy(true);
    try {
      const res = await requestEmailChange({ new_email: trimmed });
      setEmailOtpStep(true);
      setEmailCode("");
      toast.showToast(
        res?.detail ||
          "A 6-digit verification code was sent to your new email.",
        "success",
      );
    } catch (err) {
      toast.showToast(
        err?.message || "Could not send email verification code.",
        "error",
      );
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleConfirmEmailOtp(event) {
    event.preventDefault();
    if (emailBusy) return;

    const cleanCode = emailCode.replace(/\D/g, "");
    if (cleanCode.length !== 6) {
      toast.showToast("Enter the 6-digit email verification code.", "error");
      return;
    }

    setEmailBusy(true);
    try {
      const res = await confirmContactChange({
        channel: "email",
        code: cleanCode,
      });
      await refreshUser();
      setEmailOtpStep(false);
      setNewEmail("");
      setEmailCode("");
      toast.showToast(
        res?.detail || "Email address updated successfully.",
        "success",
      );
    } catch (err) {
      toast.showToast(
        err?.message || "Invalid or expired email verification code.",
        "error",
      );
    } finally {
      setEmailBusy(false);
    }
  }

  return (
    <div className="profile-layout">
      <section className="workspace-card profile-preview">
        <div
          className="profile-avatar-large"
          style={
            avatarPreview
              ? {
                  backgroundImage: `url(${avatarPreview})`,
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                  color: "transparent",
                }
              : undefined
          }
        >
          {displayName.slice(0, 1).toUpperCase()}
        </div>

        <label
          className="secondary-action"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.45rem",
            cursor: "pointer",
            marginTop: "0.5rem",
          }}
        >
          <Camera size={15} />
          Change photo
          <input
            type="file"
            accept="image/*"
            onChange={handleAvatarChange}
            style={{ display: "none" }}
          />
        </label>

        <h2>{displayName}</h2>
        <p>@{username || "username"}</p>
        <p>{user?.email}</p>

        <span className="profile-demo-badge">
          <UserRound size={14} />{" "}
          {user?.email_verified ? "Verified account" : "Unverified email"}
        </span>

        <p>{about || bio || "Add a short introduction about yourself."}</p>
      </section>

      <div style={{ display: "grid", gap: "1.25rem" }}>
        <form
          className="workspace-card profile-form"
          onSubmit={handleSaveProfile}
        >
          <h2>Profile information</h2>

          <label>
            First name
            <input
              type="text"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              required
              maxLength={150}
            />
          </label>

          <label>
            Last name
            <input
              type="text"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              required
              maxLength={150}
            />
          </label>

          <label>
            Username
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              maxLength={150}
            />
          </label>

          <label>
            About
            <input
              type="text"
              value={about}
              onChange={(e) => setAbout(e.target.value)}
              maxLength={255}
              placeholder="Available, at work, etc."
            />
          </label>

          <label>
            Bio
            <textarea
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={500}
              placeholder="A little about you..."
            />
          </label>

          <button
            className="primary-action"
            type="submit"
            disabled={savingProfile}
          >
            <Save size={16} />
            {savingProfile ? "Saving…" : "Save profile"}
          </button>
        </form>

        {/* Optional Phone Number & SMS OTP Verification */}
        <section className="workspace-card profile-form">
          <h2>
            <Phone
              size={17}
              style={{ marginRight: 6, verticalAlign: "middle" }}
            />
            Phone number (optional)
          </h2>
          <p style={{ fontSize: "0.9rem", opacity: 0.85 }}>
            Current phone:{" "}
            <strong>{user?.phone_number || "Not added yet"}</strong>{" "}
            {user?.phone_number &&
              (user?.phone_verified ? (
                <span style={{ color: "#10b981", marginLeft: 6 }}>
                  <CheckCircle2 size={14} style={{ verticalAlign: "middle" }} />{" "}
                  Verified
                </span>
              ) : (
                <span style={{ color: "#f59e0b", marginLeft: 6 }}>
                  <ShieldAlert size={14} style={{ verticalAlign: "middle" }} />{" "}
                  Unverified
                </span>
              ))}
          </p>

          {!phoneOtpStep ? (
            <form
              onSubmit={handleRequestPhoneOtp}
              style={{ display: "grid", gap: "0.75rem" }}
            >
              <label>
                {user?.phone_number ? "New phone number" : "Add phone number"}
                <input
                  type="tel"
                  placeholder="e.g. 08012345678 or +2348012345678"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  required
                />
              </label>
              <button
                className="secondary-action"
                type="submit"
                disabled={phoneBusy}
              >
                <Send size={15} />
                {phoneBusy ? "Sending SMS code…" : "Send SMS verification code"}
              </button>
            </form>
          ) : (
            <form
              onSubmit={handleConfirmPhoneOtp}
              style={{ display: "grid", gap: "0.75rem" }}
            >
              <label>
                Enter 6-digit SMS code sent to {newPhone}
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="123456"
                  value={phoneCode}
                  onChange={(e) =>
                    setPhoneCode(e.target.value.replace(/\D/g, ""))
                  }
                  required
                />
              </label>
              <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
                <button
                  className="primary-action"
                  type="submit"
                  disabled={phoneBusy}
                >
                  {phoneBusy ? "Verifying…" : "Verify phone number"}
                </button>
                <button
                  className="secondary-action"
                  type="button"
                  onClick={() => {
                    setPhoneOtpStep(false);
                    setPhoneCode("");
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Email Address Change & OTP Verification */}
        <section className="workspace-card profile-form">
          <h2>
            <Mail
              size={17}
              style={{ marginRight: 6, verticalAlign: "middle" }}
            />
            Email address
          </h2>
          <p style={{ fontSize: "0.9rem", opacity: 0.85 }}>
            Current email: <strong>{user?.email}</strong>{" "}
            {user?.email_verified && (
              <span style={{ color: "#10b981", marginLeft: 6 }}>
                <CheckCircle2 size={14} style={{ verticalAlign: "middle" }} />{" "}
                Verified
              </span>
            )}
          </p>

          {!emailOtpStep ? (
            <form
              onSubmit={handleRequestEmailOtp}
              style={{ display: "grid", gap: "0.75rem" }}
            >
              <label>
                New email address
                <input
                  type="email"
                  placeholder="new-email@example.com"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  required
                />
              </label>
              <button
                className="secondary-action"
                type="submit"
                disabled={emailBusy}
              >
                <Send size={15} />
                {emailBusy ? "Sending code…" : "Send email verification code"}
              </button>
            </form>
          ) : (
            <form
              onSubmit={handleConfirmEmailOtp}
              style={{ display: "grid", gap: "0.75rem" }}
            >
              <label>
                Enter 6-digit code sent to {newEmail}
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="123456"
                  value={emailCode}
                  onChange={(e) =>
                    setEmailCode(e.target.value.replace(/\D/g, ""))
                  }
                  required
                />
              </label>
              <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
                <button
                  className="primary-action"
                  type="submit"
                  disabled={emailBusy}
                >
                  {emailBusy ? "Verifying…" : "Confirm new email"}
                </button>
                <button
                  className="secondary-action"
                  type="button"
                  onClick={() => {
                    setEmailOtpStep(false);
                    setEmailCode("");
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}

export default function ProfilePage() {
  const { user, setUser, refreshUser } = useAuth();

  return (
    <WorkspacePage
      title="My profile"
      subtitle="Manage the information shown to your contacts"
      active="/app/profile"
    >
      <ProfileFormContent
        key={user?.id ?? "guest"}
        user={user}
        setUser={setUser}
        refreshUser={refreshUser}
      />
    </WorkspacePage>
  );
}
