import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  LockKeyhole,
  Mail,
  RefreshCw,
} from "lucide-react";
import Logo from "../../components/common/Logo.jsx";
import ThemeToggle from "../../components/common/ThemeToggle.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import {
  confirmPasswordReset,
  requestPasswordReset,
} from "../../services/authService.js";

const RESEND_COOLDOWN_SECONDS = 60;

export default function ForgotPassword() {
  const navigate = useNavigate();
  const { showToast } = useToast();

  // Steps: "request" -> "confirm" -> "done"
  const [step, setStep] = useState("request");
  const [email, setEmail] = useState("");
  const [digits, setDigits] = useState(["", "", "", "", "", ""]);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});

  const otpRefs = useRef([]);

  useEffect(() => {
    if (cooldownLeft <= 0) return undefined;
    const timer = window.setInterval(() => {
      setCooldownLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownLeft]);

  useEffect(() => {
    if (step === "confirm" && otpRefs.current[0]) {
      otpRefs.current[0].focus();
    }
  }, [step]);

  function handleDigitChange(index, rawValue) {
    const cleaned = rawValue.replace(/\D/g, "");
    if (!cleaned) {
      setDigits((prev) => {
        const next = [...prev];
        next[index] = "";
        return next;
      });
      return;
    }

    if (cleaned.length > 1) {
      const chars = cleaned.slice(0, 6).split("");
      setDigits((prev) => {
        const next = [...prev];
        chars.forEach((ch, offset) => {
          if (index + offset < 6) next[index + offset] = ch;
        });
        return next;
      });
      const focusIdx = Math.min(index + chars.length, 5);
      otpRefs.current[focusIdx]?.focus();
      return;
    }

    setDigits((prev) => {
      const next = [...prev];
      next[index] = cleaned;
      return next;
    });
    setError("");

    if (index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  }

  function handleDigitKeyDown(index, event) {
    if (event.key === "Backspace" && !digits[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    } else if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      otpRefs.current[index - 1]?.focus();
    } else if (event.key === "ArrowRight" && index < 5) {
      event.preventDefault();
      otpRefs.current[index + 1]?.focus();
    }
  }

  function handleDigitPaste(event) {
    event.preventDefault();
    const pasted = event.clipboardData
      .getData("text")
      .replace(/\D/g, "")
      .slice(0, 6);
    if (!pasted) return;

    const next = ["", "", "", "", "", ""];
    pasted.split("").forEach((ch, idx) => {
      next[idx] = ch;
    });
    setDigits(next);
    setError("");
    otpRefs.current[Math.min(pasted.length, 5)]?.focus();
  }

  async function handleRequestReset(event) {
    event.preventDefault();
    if (submitting) return;

    setError("");
    const trimmedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError("Enter a valid email address.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await requestPasswordReset({ email: trimmedEmail });
      setEmail(trimmedEmail);
      setDigits(["", "", "", "", "", ""]);
      setCooldownLeft(RESEND_COOLDOWN_SECONDS);
      setStep("confirm");
      showToast(
        res?.detail || "If an account matches that email, a code has been sent.",
        "success"
      );
    } catch (err) {
      setError(err?.message || "Password recovery isn't available right now.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResendCode() {
    if (resending || cooldownLeft > 0) return;

    setError("");
    setResending(true);
    try {
      await requestPasswordReset({ email });
      setDigits(["", "", "", "", "", ""]);
      setCooldownLeft(RESEND_COOLDOWN_SECONDS);
      showToast("A new password-reset code has been sent if the email exists.", "success");
      otpRefs.current[0]?.focus();
    } catch (err) {
      setError(err?.message || "Could not resend the password-reset code.");
    } finally {
      setResending(false);
    }
  }

  async function handleConfirmReset(event) {
    event.preventDefault();
    if (submitting) return;

    setError("");
    setFieldErrors({});

    const code = digits.join("");
    if (code.length !== 6) {
      setError("Enter the 6-digit verification code sent to your email.");
      return;
    }

    if (!newPassword || newPassword.length < 8) {
      setFieldErrors({ new_password: "Use at least 8 characters for your new password." });
      setError("Please fix the highlighted fields.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setFieldErrors({ confirm_password: "The passwords do not match." });
      setError("Please fix the highlighted fields.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await confirmPasswordReset({
        email,
        code,
        new_password: newPassword,
        confirm_password: confirmPassword,
      });

      setStep("done");
      showToast(
        res?.detail || "Password reset successfully. You can now log in.",
        "success"
      );
      window.setTimeout(() => {
        navigate("/sign-in", { replace: true, state: { email } });
      }, 1400);
    } catch (err) {
      const details = err?.details;
      if (details && typeof details === "object") {
        const mapped = {};
        for (const [key, value] of Object.entries(details)) {
          if (key !== "detail" && key !== "error" && key !== "non_field_errors") {
            mapped[key] = Array.isArray(value) ? value.join(" ") : String(value);
          }
        }
        setFieldErrors(mapped);
      }
      setError(err?.message || "Could not reset your password. Check your code and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page auth-page-centered">
      <div className="auth-topbar">
        <Link className="auth-brand" to="/sign-in" aria-label="Chatterly home">
          <Logo />
        </Link>
        <ThemeToggle />
      </div>

      <section className="auth-recovery-card">
        <div className="auth-recovery-icon">
          {step === "done" ? (
            <CheckCircle2 size={27} />
          ) : step === "confirm" ? (
            <KeyRound size={27} />
          ) : (
            <Mail size={27} />
          )}
        </div>

        {step === "done" ? (
          <>
            <span className="auth-kicker">PASSWORD UPDATED</span>
            <h2>Password reset complete</h2>
            <p className="auth-subtitle">
              Your password has been updated. Redirecting you to sign in…
            </p>
            <Link
              className="auth-submit auth-submit-link"
              to="/sign-in"
              state={{ email }}
            >
              Back to sign in <ArrowRight size={18} />
            </Link>
          </>
        ) : step === "confirm" ? (
          <>
            <span className="auth-kicker">STEP 2 OF 2 — VERIFY & RESET</span>
            <h2>Create a new password</h2>
            <p className="auth-subtitle">
              Enter the 6-digit code sent to <strong>{email}</strong> along with
              your new password.
            </p>

            <form className="auth-form" onSubmit={handleConfirmReset} noValidate>
              {error && (
                <div className="auth-error" role="alert">
                  {error}
                </div>
              )}

              <label className="auth-label">6-digit reset code</label>
              <div
                className="auth-otp-grid"
                role="group"
                aria-label="Six-digit password reset code"
                onPaste={handleDigitPaste}
              >
                {digits.map((digit, index) => (
                  <input
                    key={index}
                    ref={(el) => {
                      otpRefs.current[index] = el;
                    }}
                    className="auth-otp-digit"
                    type="text"
                    inputMode="numeric"
                    autoComplete={index === 0 ? "one-time-code" : "off"}
                    maxLength={6}
                    aria-label={`Reset code digit ${index + 1}`}
                    value={digit}
                    onChange={(event) =>
                      handleDigitChange(index, event.target.value)
                    }
                    onKeyDown={(event) => handleDigitKeyDown(index, event)}
                  />
                ))}
              </div>

                            <div className="auth-otp-meta">
                <button
                  type="button"
                  className="auth-resend-btn"
                  onClick={() => {
                    setStep("request");
                    setError("");
                  }}
                >
                  Change email
                </button>
                <button
                  type="button"
                  className="auth-resend-btn"
                  onClick={handleResendCode}
                  disabled={resending || cooldownLeft > 0}
                >
                  <RefreshCw
                    size={13}
                    style={{ marginRight: 4, verticalAlign: "middle" }}
                  />
                  {resending
                    ? "Sending…"
                    : cooldownLeft > 0
                      ? `Resend in ${cooldownLeft}s`
                      : "Resend code"}
                </button>
              </div>

              <label className="auth-label" htmlFor="reset-new-password">
                New password
              </label>
              <div className="auth-input-wrap">
                <LockKeyhole size={18} aria-hidden="true" />
                <input
                  id="reset-new-password"
                  type={showNewPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="Enter your new password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  required
                />
                <button
                  className="auth-input-action"
                  type="button"
                  onClick={() => setShowNewPassword((prev) => !prev)}
                  aria-label={
                    showNewPassword ? "Hide password" : "Show password"
                  }
                >
                  {showNewPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {fieldErrors.new_password && (
                <small className="auth-field-error" role="alert">
                  {fieldErrors.new_password}
                </small>
              )}

              <label className="auth-label" htmlFor="reset-confirm-password">
                Confirm new password
              </label>
              <div className="auth-input-wrap">
                <LockKeyhole size={18} aria-hidden="true" />
                <input
                  id="reset-confirm-password"
                  type={showConfirmPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="Confirm your new password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  required
                />
                <button
                  className="auth-input-action"
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  aria-label={
                    showConfirmPassword
                      ? "Hide confirm password"
                      : "Show confirm password"
                  }
                >
                  {showConfirmPassword ? (
                    <EyeOff size={18} />
                  ) : (
                    <Eye size={18} />
                  )}
                </button>
              </div>
              {fieldErrors.confirm_password && (
                <small className="auth-field-error" role="alert">
                  {fieldErrors.confirm_password}
                </small>
              )}

              <button
                className="auth-submit"
                type="submit"
                disabled={submitting}
              >
                {submitting ? "Updating password…" : "Reset password"}
                {!submitting && <ArrowRight size={18} />}
              </button>
            </form>

            <Link className="auth-back-link" to="/sign-in">
              <ArrowLeft size={16} /> Back to sign in
            </Link>
          </>
        ) : (
          <>
            <span className="auth-kicker">ACCOUNT RECOVERY</span>
            <h2>Forgot your password?</h2>
            <p className="auth-subtitle">
              Enter the email address associated with your account and we'll
              send you a 6-digit reset code.
            </p>
            <form className="auth-form" onSubmit={handleRequestReset} noValidate>
              {error && (
                <div className="auth-error" role="alert">
                  {error}
                </div>
              )}
              <label className="auth-label" htmlFor="recovery-email">
                Email address
              </label>
              <div className="auth-input-wrap">
                <Mail size={18} aria-hidden="true" />
                <input
                  id="recovery-email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </div>
              <button
                className="auth-submit"
                type="submit"
                disabled={submitting}
              >
                {submitting ? "Sending code…" : "Send reset code"}
                {!submitting && <ArrowRight size={18} />}
              </button>
            </form>
            <Link className="auth-back-link" to="/sign-in">
              <ArrowLeft size={16} /> Back to sign in
            </Link>
          </>
        )}
      </section>

      <footer className="auth-footer">
        <span>© {new Date().getFullYear()} Chatterly</span>
        <span>Made for meaningful connections</span>
      </footer>
    </main>
  );
}

