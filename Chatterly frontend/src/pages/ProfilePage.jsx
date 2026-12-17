import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AtSign,
  Calendar,
  Camera,
  CheckCircle2,
  Eye,
  Lock,
  Mail,
  Palette,
  Phone,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";

import WorkspacePage from "./WorkspacePage.jsx";
import Avatar from "../components/common/Avatar.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import {
  getPrivacySettings,
  updateProfile,
} from "../services/profileService.js";
import {
  confirmContactChange,
  requestEmailChange,
  requestPhoneChange,
} from "../services/authService.js";

const VISIBILITY_LABELS = {
  everyone: "Everyone",
  friends: "Friends only",
  nobody: "Nobody",
};

function formatVisibility(value) {
  if (!value) return "Friends only";
  return VISIBILITY_LABELS[value] || value;
}

function formatMemberSince(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString([], { month: "long", year: "numeric" });
}


function ProfileFormContent({ user, setUser, refreshUser }) {
  const toast = useToast();
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const initialAvatar = user?.profile_picture || user?.avatar || "";

  // Profile fields
  const [firstName, setFirstName] = useState(user?.first_name || "");
  const [lastName, setLastName] = useState(user?.last_name || "");
  const [username, setUsername] = useState(user?.username || "");
  const [about, setAbout] = useState(user?.about || "");
  const [bio, setBio] = useState(user?.bio || "");
  const [avatarFile, setAvatarFile] = useState(null);
  const [avatarPreview, setAvatarPreview] = useState(initialAvatar);
  const [savingProfile, setSavingProfile] = useState(false);

  // Privacy summary so user knows who can see their profile fields
  const [privacy, setPrivacy] = useState(null);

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

  useEffect(() => {
    let cancelled = false;
    getPrivacySettings()
      .then((data) => {
        if (!cancelled) setPrivacy(data);
      })
      .catch(() => {
        /* Non-blocking: privacy summary badges will gracefully fallback */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (avatarPreview && avatarPreview.startsWith("blob:")) {
        URL.revokeObjectURL(avatarPreview);
      }
    };
  }, [avatarPreview]);

  const displayName =
    `${firstName} ${lastName}`.trim() || username || "Chatterly User";

  const isDirty =
    firstName.trim() !== (user?.first_name || "") ||
    lastName.trim() !== (user?.last_name || "") ||
    username.trim() !== (user?.username || "") ||
    about.trim() !== (user?.about || "") ||
    bio.trim() !== (user?.bio || "") ||
    Boolean(avatarFile);

  function handleAvatarChange(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast.showToast("Please select a valid image file.", "error");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      toast.showToast("Image must be smaller than 5 MB.", "error");
      return;
    }

    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
  }

  function handleDiscardChanges() {
    setFirstName(user?.first_name || "");
    setLastName(user?.last_name || "");
    setUsername(user?.username || "");
    setAbout(user?.about || "");
    setBio(user?.bio || "");
    setAvatarFile(null);
    setAvatarPreview(initialAvatar);
    if (fileInputRef.current) fileInputRef.current.value = "";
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
      const nextPic = updated?.profile_picture || updated?.avatar || "";
      if (nextPic) setAvatarPreview(nextPic);
      if (fileInputRef.current) fileInputRef.current.value = "";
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
  const memberSince = formatMemberSince(user?.created_at);

  return (
    <div className="profile-layout-v2">
      {/* Left Identity Summary Card */}
      <aside className="workspace-card profile-identity-card">

        {/* <aside>      */}

      
        <div className="profile-banner-accent" aria-hidden="true" />

        <div className="profile-avatar-block">
          <div className="profile-avatar-ring">
            <Avatar
              name={displayName}
              src={avatarPreview || null}
              size="xl"
              online
            />
          </div>

          <div className="profile-avatar-actions">
            <label className="secondary-action profile-upload-trigger">
              <Camera size={14} />
              <span>{avatarPreview ? "Change photo" : "Upload photo"}</span>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleAvatarChange}
                className="sr-only"
              />
            </label>

            {avatarFile && (
              <button
                type="button"
                className="secondary-action"
                onClick={() => {
                  setAvatarFile(null);
                  setAvatarPreview(initialAvatar);
                  if (fileInputRef.current) fileInputRef.current.value = "";
                }}
                aria-label="Discard selected photo"
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
          {avatarFile && (
            <small className="profile-unsaved-hint">
              New photo staged — click Save profile to apply
            </small>
          )}
        </div>


        
        <h2>{displayName}</h2>

        <span className="profile-handle">@{username || "username"}</span>
        
        <div className="profile-badges-row">
          <span className="profile-pill profile-pill-online">
            <span className="profile-status-dot" aria-hidden="true" /> Active now
          </span>

          {user?.email_verified ? (
            <span className="profile-pill profile-pill-verified">
              <CheckCircle2 size={13} /> Verified email
            </span>
          ) : (
            <span className="profile-pill profile-pill-warning">
              <ShieldAlert size={13} /> Unverified email
            </span>
          )}

          {user?.phone_number && (
            <span
              className={`profile-pill ${user?.phone_verified ? "profile-pill-verified" : "profile-pill-warning"}`}
            >
              {user?.phone_verified ? (
                <CheckCircle2 size={13} />
              ) : (
                <ShieldAlert size={13} />
              )}
              {user?.phone_verified ? "Phone verified" : "Phone unverified"}
            </span>
          )}

        </div>

        {about && (
          <div className="profile-status-callout">
            <span>{about}</span>
          </div>
        )}

        <p className="profile-bio-preview">
          {bio || "Add a short bio so friends know a bit more about you."}
        </p>

        <div className="profile-meta-list">
          {user?.email && (
            <div className="profile-meta-item">
              <Mail size={15} />
              <div>
                <strong>{user.email}</strong>
                <small>
                  Visible to: {formatVisibility(privacy?.email_visibility)}
                </small>
              </div>
            </div>
          )}

          {user?.phone_number && (
            <div className="profile-meta-item">
              <Phone size={15} />
              <div>
                <strong>{user.phone_number}</strong>
                <small>
                  Visible to: {formatVisibility(privacy?.phone_visibility)}
                </small>
              </div>
            </div>
          )}
          
          <div className="profile-meta-item">
            <Eye size={15} />
            <div>
              <strong>Profile photo &amp; about</strong>
              <small>
                Photo: {formatVisibility(privacy?.profile_photo_visibility)} ·{" "}
                About: {formatVisibility(privacy?.about_visibility)}
              </small>
            </div>
          </div>

          {memberSince && (
            <div className="profile-meta-item">
              <Calendar size={15} />
              <div>
                <strong>Member since {memberSince}</strong>
                <small>Chatterly verified account</small>
              </div>
            </div>
          )}
        </div>

        <div className="profile-quick-links">
          <button
            type="button"
            className="secondary-action profile-privacy-link"
            onClick={() => navigate("/app/privacy")}
          >
            <ShieldCheck size={15} /> Privacy &amp; visibility
          </button>
          <button
            type="button"
            className="secondary-action profile-privacy-link"
            onClick={() => navigate("/app/appearance")}
          >
            <Palette size={15} /> Theme &amp; appearance
          </button>
        </div>
      </aside>

      {/* Right Forms Column */}
      <div className="profile-forms-column">
        <form
          className="workspace-card profile-form-card"
          onSubmit={handleSaveProfile}
        >
          <div className="profile-card-header">
            <div>
              <h2>Public profile details</h2>
              <p>
                Your name and username help friends find and recognize you on
                Chatterly.
              </p>
            </div>
            {isDirty && (
              <span className="profile-dirty-badge">Unsaved changes</span>
            )}
          </div>

          <div className="profile-field-grid">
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
          </div>

          <div className="profile-field-grid">
            <label>
              Username
              <div className="profile-input-icon-wrap">
                <AtSign size={14} aria-hidden="true" />
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  maxLength={150}
                />
              </div>
            </label>

            <label>
              About status
              <input
                type="text"
                value={about}
                onChange={(e) => setAbout(e.target.value)}
                maxLength={255}
                placeholder="Available, at work, etc."
              />
            </label>
          </div>

          <label>
            Bio
            <textarea
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={500}
              placeholder="Write a brief introduction about yourself..."
            />
            <span className="profile-char-count">{bio.length}/500</span>
          </label>

          <div className="profile-form-actions">
            {isDirty && (
              <button
                type="button"
                className="secondary-action"
                onClick={handleDiscardChanges}
                disabled={savingProfile}
              >
                <RotateCcw size={15} /> Reset
              </button>
            )}
            <button
              className="primary-action"
              type="submit"
              disabled={savingProfile || !isDirty}
            >
              <Save size={15} />
              {savingProfile ? "Saving changes…" : "Save profile"}
            </button>
          </div>
        </form>

        <div className="profile-contact-grid">
          {/* Email Address Change & OTP Verification */}
          <section className="workspace-card profile-form-card">
            <div className="profile-card-header">
              <div>
                <h2>
                  <Mail size={16} /> Email address
                </h2>
                <p>Used for account sign-in, recovery, and alerts.</p>
              </div>
            </div>

            <div className="profile-current-contact">
              <span>{user?.email || "No email set"}</span>
              {user?.email_verified ? (
                <span className="profile-pill profile-pill-verified">
                  <CheckCircle2 size={12} /> Verified
                </span>
              ) : (
                <span className="profile-pill profile-pill-warning">
                  <ShieldAlert size={12} /> Unverified
                </span>
              )}
            </div>

            {!emailOtpStep ? (
              <form
                className="profile-subform"
                onSubmit={handleRequestEmailOtp}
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
                  disabled={emailBusy || !newEmail.trim()}
                >
                  <Send size={14} />
                  {emailBusy ? "Sending code…" : "Send verification code"}
                </button>
              </form>
            ) : (
              <form
                className="profile-subform"
                onSubmit={handleConfirmEmailOtp}
              >
                <label>
                  6-digit code sent to <strong>{newEmail}</strong>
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
                <div className="profile-inline-actions">
                  <button
                    className="primary-action"
                    type="submit"
                    disabled={emailBusy}
                  >
                    {emailBusy ? "Verifying…" : "Confirm email"}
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

          {/* Optional Phone Number & SMS OTP Verification */}
          <section className="workspace-card profile-form-card">
            <div className="profile-card-header">
              <div>
                <h2>
                  <Phone size={16} /> Phone number
                </h2>
                <p>
                  Optional — helps friends find you via contact discovery.
                </p>
              </div>
            </div>

            <div className="profile-current-contact">
              <span>{user?.phone_number || "Not added yet"}</span>
              {user?.phone_number &&
                (user?.phone_verified ? (
                  <span className="profile-pill profile-pill-verified">
                    <CheckCircle2 size={12} /> Verified
                  </span>
                ) : (
                  <span className="profile-pill profile-pill-warning">
                    <ShieldAlert size={12} /> Unverified
                  </span>
                ))}
            </div>

            {!phoneOtpStep ? (
              <form
                className="profile-subform"
                onSubmit={handleRequestPhoneOtp}
              >
                <label>
                  {user?.phone_number
                    ? "Update phone number"
                    : "Add phone number"}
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
                  disabled={phoneBusy || !newPhone.trim()}
                >
                  <Send size={14} />
                  {phoneBusy ? "Sending SMS…" : "Send SMS code"}
                </button>
              </form>
            ) : (
              <form
                className="profile-subform"
                onSubmit={handleConfirmPhoneOtp}
              >
                <label>
                  6-digit SMS code sent to <strong>{newPhone}</strong>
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
                <div className="profile-inline-actions">
                  <button
                    className="primary-action"
                    type="submit"
                    disabled={phoneBusy}
                  >
                    {phoneBusy ? "Verifying…" : "Verify phone"}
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
        </div>

        <div className="profile-security-footnote">
          <Lock size={14} />
          <span>
            Email and phone visibility are strictly enforced on the server
            according to your privacy preferences.
          </span>
        </div>
      </div>
    </div>
  );
}

export default function ProfilePage() {
  const { user, setUser, refreshUser } = useAuth();

  return (
    <WorkspacePage
      title="My profile"
      subtitle="Manage your personal details, avatar, and verified contact channels"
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

