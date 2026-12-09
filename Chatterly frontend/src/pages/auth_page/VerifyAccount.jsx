import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  MailCheck,
  RefreshCw,
} from "lucide-react";
import Logo from "../../components/common/Logo.jsx";
import ThemeToggle from "../../components/common/ThemeToggle.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import {
  getPendingVerificationEmail,
  getVerificationToken,
} from "../../services/api.js";
import {
  confirmVerificationCode,
  requestVerificationCode,
} from "../../services/authService.js";

const OTP_EXPIRY_SECONDS = 10 * 60; // Matches backend CODE_EXPIRY_MINUTES = 10
const RESEND_COOLDOWN_SECONDS = 60;

function formatSeconds(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function VerifyAccount() {
  const location = useLocation();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const email = location.state?.email || getPendingVerificationEmail();
  const hasVerificationToken = Boolean(getVerificationToken());

  const [digits, setDigits] = useState(["", "", "", "", "", ""]);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState("");
  const [verified, setVerified] = useState(false);

  const [expiryLeft, setExpiryLeft] = useState(OTP_EXPIRY_SECONDS);
  const [cooldownLeft, setCooldownLeft] = useState(RESEND_COOLDOWN_SECONDS);

  const inputRefs = useRef([]);

  useEffect(() => {
    if (!hasVerificationToken || verified) return undefined;

    const timer = window.setInterval(() => {
      setExpiryLeft((prev) => (prev > 0 ? prev - 1 : 0));
      setCooldownLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => window.clearInterval(timer);
  }, [hasVerificationToken, verified]);

  useEffect(() => {
    if (hasVerificationToken && inputRefs.current[0]) {
      inputRefs.current[0].focus();
    }
  }, [hasVerificationToken]);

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

    // Handle multi-character input or mobile autofill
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
      inputRefs.current[focusIdx]?.focus();
      return;
    }

    setDigits((prev) => {
      const next = [...prev];
      next[index] = cleaned;
      return next;
    });
    setError("");

    if (index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  }

  function handleKeyDown(index, event) {
    if (event.key === "Backspace" && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      inputRefs.current[index - 1]?.focus();
    } else if (event.key === "ArrowRight" && index < 5) {
      event.preventDefault();
      inputRefs.current[index + 1]?.focus();
    }
  }

  function handlePaste(event) {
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

    const focusIdx = Math.min(pasted.length, 5);
    inputRefs.current[focusIdx]?.focus();
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting) return;

    const code = digits.join("");
    if (code.length !== 6) {
      setError("Enter the complete 6-digit verification code.");
      return;
    }

    if (expiryLeft <= 0) {
      setError("This verification code has expired. Request a new code below.");
      return;
    }

    setError("");
    setSubmitting(true);

    try {
      await confirmVerificationCode({ channel: "email", code });
      setVerified(true);
      showToast("Email verified! You can now sign in.", "success");
      window.setTimeout(() => {
        navigate("/sign-in", {
          replace: true,
          state: { email, verified: true },
        });
      }, 1200);
    } catch (err) {
      setError(err?.message || "Invalid or expired verification code.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResend() {
    if (resending || cooldownLeft > 0) return;

    setError("");
    setResending(true);
    try {
      await requestVerificationCode({ channel: "email" });
      setDigits(["", "", "", "", "", ""]);
      setExpiryLeft(OTP_EXPIRY_SECONDS);
      setCooldownLeft(RESEND_COOLDOWN_SECONDS);
      showToast("A new 6-digit verification code has been sent.", "success");
      inputRefs.current[0]?.focus();
    } catch (err) {
      setError(err?.message || "Could not resend the verification code.");
    } finally {
      setResending(false);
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
          {verified ? <CheckCircle2 size={27} /> : <MailCheck size={27} />}
        </div>

        {!hasVerificationToken && !verified ? (
          <>
            <span className="auth-kicker">VERIFICATION SESSION</span>
            <h2>Start or resume verification</h2>
            <p className="auth-subtitle">
              Your verification session was not found or has ended. Create an
              account or sign in to continue.
            </p>
            <Link className="auth-submit auth-submit-link" to="/sign-in">
              Go to sign in <ArrowRight size={18} />
            </Link>
            <Link className="auth-back-link" to="/sign-up">
              <ArrowLeft size={16} /> Create a new account
            </Link>
          </>
        ) : verified ? (
          <>
            <span className="auth-kicker">EMAIL VERIFIED</span>
            <h2>You're all set</h2>
            <p className="auth-subtitle">
              Your email address <strong>{email}</strong> is now verified.
              Redirecting you to sign in…
            </p>
            <Link className="auth-submit auth-submit-link" to="/sign-in">
              Continue to sign in <ArrowRight size={18} />
            </Link>
          </>
        ) : (
          <>
            <span className="auth-kicker">VERIFY YOUR EMAIL</span>
            <h2>Enter your 6-digit code</h2>
            <p className="auth-subtitle">
              We sent a verification code to{" "}
              <strong>{email || "your email address"}</strong>.
            </p>

            <form className="auth-form" onSubmit={handleSubmit} noValidate>
              {error && (
                <div className="auth-error" role="alert">
                  {error}
                </div>
              )}

              <div
                className="auth-otp-grid"
                role="group"
                aria-label="Six-digit email verification code"
                onPaste={handlePaste}
              >
                {digits.map((digit, index) => (
                  <input
                    key={index}
                    ref={(el) => {
                      inputRefs.current[index] = el;
                    }}
                    className="auth-otp-digit"
                    type="text"
                    inputMode="numeric"
                    autoComplete={index === 0 ? "one-time-code" : "off"}
                    maxLength={6}
                    aria-label={`Digit ${index + 1}`}
                    value={digit}
                    onChange={(event) =>
                      handleDigitChange(index, event.target.value)
                    }
                    onKeyDown={(event) => handleKeyDown(index, event)}
                  />
                ))}
              </div>

              <div className="auth-otp-meta">
                <span>
                  {expiryLeft > 0
                    ? `Expires in ${formatSeconds(expiryLeft)}`
                    : "Code expired"}
                </span>
                <button
                  type="button"
                  className="auth-resend-btn"
                  onClick={handleResend}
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

              <button
                className="auth-submit"
                type="submit"
                disabled={submitting || digits.join("").length !== 6}
              >
                {submitting ? "Verifying…" : "Verify email"}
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
