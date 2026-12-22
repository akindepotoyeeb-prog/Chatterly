import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Copy,
  KeyRound,
  Laptop,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
} from "lucide-react";
import WorkspacePage from "./WorkspacePage.jsx";
import LoadingSkeleton from "../components/common/LoadingSkeleton.jsx";
import ErrorState from "../components/common/ErrorState.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import {
  disableTwoFactorRest,
  enableTwoFactorRest,
  getActiveSessionsRest,
  getCryptoDevices,
  getCurrentSessionId,
  getSecurityActivityRest,
  getTwoFactorStatusRest,
  regenerateRecoveryCodesRest,
  revokeCryptoDeviceRest,
  revokeOtherSessionsRest,
  revokeSessionRest,
  setupTwoFactorRest,
} from "../services/securityService.js";
import {
  ensureLocalCryptoDevice,
  getLocalDeviceState,
  replenishLocalPreKeysIfNeeded,
} from "../utils/cryptoEngine.js";

function formatTimestamp(iso) {
  if (!iso) return "Unknown";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Unknown";
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const EVENT_LABELS = {
  new_login: "New device login",
  device_registered: "Encryption device registered",
  device_revoked: "Encryption device revoked",
  sessions_revoked: "Other sessions signed out",
  password_changed: "Password changed",
  password_reset: "Password reset",
  email_changed: "Email address updated",
  phone_changed: "Phone number updated",
  two_fa_enabled: "Two-step verification enabled",
  two_fa_disabled: "Two-step verification disabled",
  suspicious_login: "Failed login attempt",
};

export default function SecuritySettingsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const currentSessionId = getCurrentSessionId();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sessions, setSessions] = useState([]);
  const [devices, setDevices] = useState([]);
  const [localDeviceId, setLocalDeviceId] = useState("");
  const [activity, setActivity] = useState([]);
  const [twoFactorStatus, setTwoFactorStatus] = useState({
    is_enabled: false,
    remaining_recovery_codes: 0,
  });

  // 2FA Setup / Disable / Recovery Codes UI state
  const [setupData, setSetupData] = useState(null);
  const [totpInput, setTotpInput] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState([]);
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [showDisableBox, setShowDisableBox] = useState(false);
  const [showRegenBox, setShowRegenBox] = useState(false);
  const [busyKey, setBusyKey] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      if (user?.id) {
        await ensureLocalCryptoDevice(user.id).catch(() => {});
        const local = await getLocalDeviceState(user.id);
        if (local?.deviceId) setLocalDeviceId(local.deviceId);
      }

      const [sessList, devList, tfa, actRes] = await Promise.all([
        getActiveSessionsRest(),
        getCryptoDevices(),
        getTwoFactorStatusRest(),
        getSecurityActivityRest(1),
      ]);

      setSessions(sessList);
      setDevices(devList);
      setTwoFactorStatus(tfa);
      setActivity(actRes.results);

      const activeLocal = devList.find((d) => d.is_active);
      if (user?.id && activeLocal) {
        void replenishLocalPreKeysIfNeeded(
          user.id,
          activeLocal.available_one_time_prekeys ?? 10,
        ).catch(() => {});
      }
    } catch (err) {
      setError(err?.message || "Unable to load security settings.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    let cancelled = false;
    async function initSecurity() {
      try {
        if (user?.id) {
          await ensureLocalCryptoDevice(user.id).catch(() => {});
          const local = await getLocalDeviceState(user.id);
          if (!cancelled && local?.deviceId) setLocalDeviceId(local.deviceId);
        }

        const [sessList, devList, tfa, actRes] = await Promise.all([
          getActiveSessionsRest(),
          getCryptoDevices(),
          getTwoFactorStatusRest(),
          getSecurityActivityRest(1),
        ]);

        if (cancelled) return;
        setSessions(sessList);
        setDevices(devList);
        setTwoFactorStatus(tfa);
        setActivity(actRes.results);
        setError("");

        const activeLocal = devList.find((d) => d.is_active);
        if (user?.id && activeLocal) {
          void replenishLocalPreKeysIfNeeded(
            user.id,
            activeLocal.available_one_time_prekeys ?? 10,
          ).catch(() => {});
        }
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || "Unable to load security settings.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void initSecurity();
    return () => {
      cancelled = true;
    };
  }, [user]);

  async function handleRevokeSession(sessionId) {
    if (busyKey) return;
    setBusyKey(`sess-${sessionId}`);
    try {
      await revokeSessionRest(sessionId);
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      showToast("Session revoked.", "success");
    } catch (err) {
      showToast(err?.message || "Could not revoke session.", "error");
    } finally {
      setBusyKey("");
    }
  }

  async function handleRevokeOtherSessions() {
    if (busyKey) return;
    setBusyKey("revoke-others");
    try {
      const res = await revokeOtherSessionsRest(currentSessionId || null);
      showToast(
        `Signed out ${res.revoked_count ?? 0} other session(s).`,
        "success",
      );
      await loadAll();
    } catch (err) {
      showToast(err?.message || "Could not sign out other sessions.", "error");
    } finally {
      setBusyKey("");
    }
  }

  async function handleRevokeDevice(deviceId) {
    if (busyKey) return;
    setBusyKey(`dev-${deviceId}`);
    try {
      await revokeCryptoDeviceRest(deviceId);
      showToast("Encryption device revoked and group keys rotated.", "info");
      await loadAll();
    } catch (err) {
      showToast(err?.message || "Could not revoke device.", "error");
    } finally {
      setBusyKey("");
    }
  }

  async function handleStart2FASetup() {
    if (busyKey) return;
    setBusyKey("2fa-setup");
    try {
      const data = await setupTwoFactorRest();
      setSetupData(data);
      setTotpInput("");
    } catch (err) {
      showToast(err?.message || "Could not start 2FA setup.", "error");
    } finally {
      setBusyKey("");
    }
  }

  async function handleConfirmEnable2FA(event) {
    event.preventDefault();
    if (busyKey) return;
    setBusyKey("2fa-enable");
    try {
      const res = await enableTwoFactorRest(totpInput.trim());
      setRecoveryCodes(res.recovery_codes || []);
      setSetupData(null);
      setTotpInput("");
      showToast(
        "Two-step verification enabled! Save your recovery codes.",
        "success",
      );
      await loadAll();
    } catch (err) {
      showToast(err?.message || "Invalid 6-digit authenticator code.", "error");
    } finally {
      setBusyKey("");
    }
  }

  async function handleDisable2FA(event) {
    event.preventDefault();
    if (busyKey) return;
    setBusyKey("2fa-disable");
    try {
      await disableTwoFactorRest(passwordConfirm);
      setPasswordConfirm("");
      setShowDisableBox(false);
      setRecoveryCodes([]);
      showToast("Two-step verification disabled.", "info");
      await loadAll();
    } catch (err) {
      showToast(err?.message || "Could not disable 2FA.", "error");
    } finally {
      setBusyKey("");
    }
  }

  async function handleRegenerateCodes(event) {
    event.preventDefault();
    if (busyKey) return;
    setBusyKey("2fa-regen");
    try {
      const res = await regenerateRecoveryCodesRest(passwordConfirm);
      setRecoveryCodes(res.recovery_codes || []);
      setPasswordConfirm("");
      setShowRegenBox(false);
      showToast("New recovery codes generated.", "success");
      await loadAll();
    } catch (err) {
      showToast(
        err?.message || "Could not regenerate recovery codes.",
        "error",
      );
    } finally {
      setBusyKey("");
    }
  }

  function copyRecoveryCodes() {
    if (!recoveryCodes.length) return;
    void navigator.clipboard?.writeText(recoveryCodes.join("\n"));
    showToast("Recovery codes copied to clipboard.", "success");
  }

  return (
    <WorkspacePage
      title="Security & devices"
      subtitle="Manage active sessions, end-to-end encryption keys, two-step verification, and security activity"
      active="/app/security"
    >
      {loading && (
        <div className="workspace-card">
          <LoadingSkeleton rows={5} />
        </div>
      )}

      {!loading && error && (
        <div className="workspace-card">
          <ErrorState
            title="Could not load security settings"
            message={error}
            onRetry={() => void loadAll()}
          />
        </div>
      )}

      {!loading && !error && (
        <div className="privacy-page-stack">
          {/* Section 1: Two-Step Verification */}
          <section className="workspace-card profile-form-card">
            <div className="profile-card-header">
              <div>
                <h2>
                  <KeyRound size={17} /> Two-step verification (Authenticator
                  App)
                </h2>
                <p>
                  Require a 6-digit TOTP authenticator code in addition to your
                  password when signing in.
                </p>
              </div>
              <span
                className={`profile-pill ${twoFactorStatus.is_enabled ? "profile-pill-verified" : "profile-pill-warning"}`}
              >
                {twoFactorStatus.is_enabled ? (
                  <>
                    <CheckCircle2 size={13} /> Enabled
                  </>
                ) : (
                  <>
                    <ShieldAlert size={13} /> Off
                  </>
                )}
              </span>
            </div>

            {!twoFactorStatus.is_enabled && !setupData && (
              <div>
                <button
                  type="button"
                  className="primary-action"
                  disabled={busyKey === "2fa-setup"}
                  onClick={() => void handleStart2FASetup()}
                >
                  <ShieldCheck size={15} /> Set up two-step verification
                </button>
              </div>
            )}

            {setupData && (
              <form
                className="profile-subform"
                onSubmit={handleConfirmEnable2FA}
              >
                <div className="discovery-privacy-box">
                  <KeyRound size={18} />
                  <div>
                    <strong>
                      1. Add this secret key to Google Authenticator, Authy, or
                      1Password
                    </strong>
                    <p style={{ wordBreak: "break-all", marginTop: 4 }}>
                      <code>{setupData.secret}</code>
                    </p>
                  </div>
                </div>

                <label>
                  2. Enter the 6-digit code shown in your authenticator app
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="123456"
                    value={totpInput}
                    onChange={(e) =>
                      setTotpInput(e.target.value.replace(/\D/g, ""))
                    }
                    required
                  />
                </label>

                <div className="profile-inline-actions">
                  <button
                    type="submit"
                    className="primary-action"
                    disabled={
                      busyKey === "2fa-enable" || totpInput.length !== 6
                    }
                  >
                    Confirm &amp; enable 2FA
                  </button>
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => setSetupData(null)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            {twoFactorStatus.is_enabled && (
              <div style={{ display: "grid", gap: 10 }}>
                <p className="muted" style={{ fontSize: "0.82rem" }}>
                  Unused recovery codes remaining:{" "}
                  <strong>
                    {twoFactorStatus.remaining_recovery_codes ?? 0}
                  </strong>
                </p>

                <div className="profile-inline-actions">
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => {
                      setShowRegenBox((prev) => !prev);
                      setShowDisableBox(false);
                      setPasswordConfirm("");
                    }}
                  >
                    <RefreshCw size={14} /> Regenerate recovery codes
                  </button>
                  <button
                    type="button"
                    className="secondary-action friend-danger-btn"
                    onClick={() => {
                      setShowDisableBox((prev) => !prev);
                      setShowRegenBox(false);
                      setPasswordConfirm("");
                    }}
                  >
                    Disable two-step verification
                  </button>
                </div>
              </div>
            )}

            {showRegenBox && (
              <form
                className="profile-subform"
                onSubmit={handleRegenerateCodes}
              >
                <label>
                  Confirm your password to generate new recovery codes
                  <input
                    type="password"
                    value={passwordConfirm}
                    onChange={(e) => setPasswordConfirm(e.target.value)}
                    required
                  />
                </label>
                <div className="profile-inline-actions">
                  <button
                    type="submit"
                    className="primary-action"
                    disabled={busyKey === "2fa-regen"}
                  >
                    Generate new codes
                  </button>
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => setShowRegenBox(false)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            {showDisableBox && (
              <form className="profile-subform" onSubmit={handleDisable2FA}>
                <label>
                  Confirm your password to disable two-step verification
                  <input
                    type="password"
                    value={passwordConfirm}
                    onChange={(e) => setPasswordConfirm(e.target.value)}
                    required
                  />
                </label>
                <div className="profile-inline-actions">
                  <button
                    type="submit"
                    className="secondary-action friend-danger-btn"
                    disabled={busyKey === "2fa-disable"}
                  >
                    Confirm disable
                  </button>
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => setShowDisableBox(false)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            {recoveryCodes.length > 0 && (
              <div
                className="workspace-card"
                style={{ background: "var(--surface-alt)" }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 8,
                  }}
                >
                  <strong style={{ fontSize: "0.82rem" }}>
                    Save these single-use recovery codes safely
                  </strong>
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={copyRecoveryCodes}
                  >
                    <Copy size={13} /> Copy all
                  </button>
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                    gap: 6,
                  }}
                >
                  {recoveryCodes.map((code) => (
                    <code key={code} style={{ fontSize: "0.82rem" }}>
                      {code}
                    </code>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Section 2: Active Sessions */}
          <section className="workspace-card profile-form-card">
            <div className="profile-card-header">
              <div>
                <h2>
                  <Laptop size={17} /> Active sessions ({sessions.length})
                </h2>
                <p>Devices currently signed into your Chatterly account.</p>
              </div>
              {sessions.length > 1 && (
                <button
                  type="button"
                  className="secondary-action friend-danger-btn"
                  disabled={busyKey === "revoke-others"}
                  onClick={() => void handleRevokeOtherSessions()}
                >
                  <LogOut size={14} /> Sign out other devices
                </button>
              )}
            </div>

            <div className="new-chat-list">
              {sessions.map((sess) => {
                const isCurrent =
                  currentSessionId && sess.id === currentSessionId;
                return (
                  <div
                    key={sess.id}
                    className="new-chat-contact"
                    style={{ cursor: "default" }}
                  >
                    <Laptop size={18} />
                    <span>
                      <strong>
                        {sess.device_name}{" "}
                        {isCurrent && (
                          <span
                            className="profile-pill profile-pill-verified"
                            style={{ marginLeft: 6 }}
                          >
                            This device
                          </span>
                        )}
                      </strong>
                      <small>
                        {sess.platform || "Web"} · {sess.browser || "Browser"}
                        {sess.ip_address ? ` · IP ${sess.ip_address}` : ""} ·
                        Last active {formatTimestamp(sess.last_active_at)}
                      </small>
                    </span>
                    {!isCurrent && (
                      <button
                        type="button"
                        className="secondary-action friend-danger-btn"
                        disabled={busyKey === `sess-${sess.id}`}
                        onClick={() => void handleRevokeSession(sess.id)}
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Section 3: Registered End-to-End Encryption Devices */}
          <section className="workspace-card profile-form-card">
            <div className="profile-card-header">
              <div>
                <h2>
                  <Smartphone size={17} /> Encryption devices &amp; safety
                  numbers
                </h2>
                <p>
                  Private keys remain exclusively in each browser&apos;s local
                  IndexedDB storage and are never sent to the server.
                </p>
              </div>
            </div>

            <div className="new-chat-list">
              {devices
                .filter((d) => d.is_active)
                .map((dev) => (
                  <div
                    key={dev.id}
                    className="new-chat-contact"
                    style={{ cursor: "default" }}
                  >
                    <ShieldCheck size={18} />
                    <span>
                      <strong>
                        {dev.device_name}
                        {localDeviceId === dev.id ? " (Current keypair)" : ""}
                      </strong>
                      <small>
                        Fingerprint: {dev.fingerprint} · Prekeys:{" "}
                        {dev.available_one_time_prekeys ?? 0}
                      </small>
                    </span>
                    <button
                      type="button"
                      className="secondary-action friend-danger-btn"
                      disabled={busyKey === `dev-${dev.id}`}
                      onClick={() => void handleRevokeDevice(dev.id)}
                    >
                      <Trash2 size={13} /> Revoke key
                    </button>
                  </div>
                ))}
            </div>
          </section>

          {/* Section 4: Recent Security Activity */}
          <section className="workspace-card profile-form-card">
            <div className="profile-card-header">
              <div>
                <h2>
                  <Activity size={17} /> Recent security activity
                </h2>
                <p>
                  Audit log of sign-ins, device changes, and account security
                  updates.
                </p>
              </div>
            </div>

            <div className="new-chat-list">
              {activity.length === 0 ? (
                <p
                  className="muted"
                  style={{ padding: "12px 0", fontSize: "0.82rem" }}
                >
                  No security events recorded yet.
                </p>
              ) : (
                activity.map((evt) => (
                  <div
                    key={evt.id}
                    className="new-chat-contact"
                    style={{ cursor: "default" }}
                  >
                    <ShieldCheck size={18} />
                    <span>
                      <strong>
                        {EVENT_LABELS[evt.event_type] || evt.event_type}
                      </strong>
                      <small>
                        {evt.device_name ? `${evt.device_name} · ` : ""}
                        {evt.ip_address ? `IP ${evt.ip_address} · ` : ""}
                        {formatTimestamp(evt.created_at)}
                      </small>
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}
    </WorkspacePage>
  );
}
