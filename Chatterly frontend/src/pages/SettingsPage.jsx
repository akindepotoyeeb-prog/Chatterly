import { useState } from "react";
import {
  Bell,
  Globe,
  LockKeyhole,
  LogOut,
  MessageSquare,
  Save,
  ShieldCheck,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import WorkspacePage from "./WorkspacePage.jsx";
import { loadSettings, saveSettings } from "../script/settingsPage.js";
import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { changePassword } from "../services/authService.js";

function Toggle({ title, desc, checked, onChange }) {
  return (
    <label className="preference-row">
      <span>
        <strong>{title}</strong>
        <small>{desc}</small>
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

export default function SettingsPage() {
  const [s, setS] = useState(loadSettings);
  const toast = useToast();
  const nav = useNavigate();
  const { signOut } = useAuth();

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const change = (k, v) => setS((p) => ({ ...p, [k]: v }));

  function save() {
    toast.showToast(
      saveSettings(s)
        ? "Preferences saved on this device."
        : "Could not save browser preferences.",
      "success"
    );
  }

  async function handlePasswordSubmit(event) {
    event.preventDefault();
    if (changingPassword) return;

    if (!currentPassword || !newPassword || !confirmPassword) {
      toast.showToast("Complete all password fields.", "error");
      return;
    }

    if (newPassword !== confirmPassword) {
      toast.showToast("New passwords do not match.", "error");
      return;
    }

    setChangingPassword(true);
    try {
      const res = await changePassword({
        current_password: currentPassword,
        new_password: newPassword,
        confirm_password: confirmPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast.showToast(res?.detail || "Password changed successfully.", "success");
    } catch (err) {
      toast.showToast(err?.message || "Could not change password.", "error");
    } finally {
      setChangingPassword(false);
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
      toast.showToast("Signed out of Chatterly.", "success");
      nav("/sign-in", { replace: true });
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <WorkspacePage
      title="Settings"
      subtitle="Manage your workspace preferences and account security"
      active="/app/settings"
      actions={
        <button className="primary-action" onClick={save}>
          <Save size={16} /> Save changes
        </button>
      }
    >
      <div className="settings-layout">
        <section className="workspace-card settings-section">
          <h2>
            <Bell size={18} /> Notifications
          </h2>
          <Toggle
            title="Desktop notifications"
            desc="Allow browser notifications when supported."
            checked={s.desktopNotifications}
            onChange={(v) => change("desktopNotifications", v)}
          />
          <Toggle
            title="Message previews"
            desc="Show message text in previews."
            checked={s.messagePreview}
            onChange={(v) => change("messagePreview", v)}
          />
          <Toggle
            title="Notification sounds"
            desc="Play a sound for new activity."
            checked={s.sound}
            onChange={(v) => change("sound", v)}
          />
        </section>

        <section className="workspace-card settings-section">
          <h2>
            <MessageSquare size={18} /> Messaging
          </h2>
          <Toggle
            title="Enter to send"
            desc="Use Enter to send messages."
            checked={s.enterToSend}
            onChange={(v) => change("enterToSend", v)}
          />
        </section>

        <section className="workspace-card settings-section">
          <h2>
            <Globe size={18} /> Language
          </h2>
          <label>
            Interface language
            <select
              value={s.language}
              onChange={(e) => change("language", e.target.value)}
            >
              <option>English</option>
              <option>Arabic</option>
              <option>French</option>
              <option>Yoruba</option>
            </select>
          </label>
        </section>

        <section className="workspace-card settings-section">
          <h2>
            <LockKeyhole size={18} /> Change password
          </h2>
          <form onSubmit={handlePasswordSubmit} style={{ display: "grid", gap: "0.75rem" }}>
            <label>
              Current password
              <input
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </label>
            <label>
              New password
              <input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </label>
            <label>
              Confirm new password
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
            </label>
            <button
              className="primary-action"
              type="submit"
              disabled={changingPassword}
            >
              <LockKeyhole size={15} />
              {changingPassword ? "Updating…" : "Update password"}
            </button>
          </form>
        </section>

        <section className="workspace-card settings-section">
          <h2>
            <ShieldCheck size={18} /> Account and privacy
          </h2>
          <p>
            Manage your privacy preferences or sign out of your current session.
          </p>
          <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap" }}>
            <button
              className="secondary-action"
              type="button"
              onClick={() => nav("/app/privacy")}
            >
              Privacy settings
            </button>
            <button
              className="secondary-action"
              type="button"
              onClick={() => nav("/app/security")}
            >
              Security & devices
            </button>
            <button
              className="secondary-action"
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
            >
              <LogOut size={15} />
              {signingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </section>
      </div>
    </WorkspacePage>
  );
}
