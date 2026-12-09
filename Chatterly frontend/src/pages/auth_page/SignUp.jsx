import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  AtSign,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  UserRound,
} from "lucide-react";
import Logo from "../../components/common/Logo.jsx";
import ThemeToggle from "../../components/common/ThemeToggle.jsx";
import { useAuth } from "../../context/AuthContext.jsx";
import { useToast } from "../../context/ToastContext.jsx";

export default function SignUp() {
  const navigate = useNavigate();
  const { signUp } = useAuth();
  const { showToast } = useToast();

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});

  function clearFieldError(field) {
    if (fieldErrors[field]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  }

  function validateForm() {
    const errors = {};
    const trimmedFirst = firstName.trim();
    const trimmedLast = lastName.trim();
    const trimmedUsername = username.trim();
    const trimmedEmail = email.trim();

    if (!trimmedFirst) {
      errors.first_name = "First name is required.";
    }
    if (!trimmedLast) {
      errors.last_name = "Last name is required.";
    }
    if (!trimmedUsername) {
      errors.username = "Username is required.";
    } else if (!/^[\w.@+-]+$/.test(trimmedUsername)) {
      errors.username = "Use letters, numbers, or @/./+/-/_ characters only.";
    }

    if (!trimmedEmail) {
      errors.email = "Email address is required.";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      errors.email = "Enter a valid email address.";
    }

    if (!password) {
      errors.password = "Password is required.";
    } else if (password.length < 8) {
      errors.password = "Use at least 8 characters for your password.";
    }

    if (!confirmPassword) {
      errors.confirm_password = "Confirm your password.";
    } else if (password !== confirmPassword) {
      errors.confirm_password = "The passwords do not match.";
    }

    return errors;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting) return;

    setError("");
    const clientErrors = validateForm();
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      setError("Please fix the highlighted fields to continue.");
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    const normalizedEmail = email.trim().toLowerCase();

    try {
      const response = await signUp({
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        username: username.trim(),
        email: normalizedEmail,
        password,
        confirm_password: confirmPassword,
      });

      showToast(
        response?.message ||
          "Account created. Check your email for your 6-digit code.",
        "success",
      );

      navigate("/verify-account", {
        replace: true,
        state: { email: response?.user?.email || normalizedEmail },
      });
    } catch (err) {
      const details = err?.details;
      if (details && typeof details === "object") {
        const mapped = {};
        for (const [key, value] of Object.entries(details)) {
          if (
            key !== "detail" &&
            key !== "error" &&
            key !== "non_field_errors"
          ) {
            mapped[key] = Array.isArray(value)
              ? value.join(" ")
              : String(value);
          }
        }
        setFieldErrors(mapped);
      }

      setError(
        err?.message || "We couldn't create your account. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-topbar">
        <Link className="auth-brand" to="/sign-in" aria-label="Chatterly home">
          <Logo />
        </Link>
        <ThemeToggle />
      </div>

      <section className="auth-layout auth-layout-signup">
        <aside className="auth-story">
          <div className="auth-story-glow" aria-hidden="true" />
          <span className="auth-eyebrow">
            <span className="auth-status-dot" /> YOUR PEOPLE, ONE PLACE
          </span>
          <h1>
            Make room for
            <br />
            <span>more connection.</span>
          </h1>
          <p>
            Create your space, bring your people closer, and make every
            conversation count.
          </p>
          <div className="auth-benefits">
            <div>
              <span className="auth-benefit-icon">01</span>
              <div>
                <strong>Simple by design</strong>
                <small>Less clutter, more conversation.</small>
              </div>
            </div>
            <div>
              <span className="auth-benefit-icon">02</span>
              <div>
                <strong>Your space, your style</strong>
                <small>Switch between light and dark themes.</small>
              </div>
            </div>
            <div>
              <span className="auth-benefit-icon">03</span>
              <div>
                <strong>Protected by default</strong>
                <small>Verified email security from day one.</small>
              </div>
            </div>
          </div>
          <div className="auth-story-footer">
            A better space for everyday conversations.
          </div>
        </aside>

        <section className="auth-form-panel">
          <div className="auth-form-wrap">
            <div className="auth-mobile-brand">
              <Logo />
            </div>
            <span className="auth-kicker">GET STARTED — IT'S FREE</span>
            <h2>Create your account</h2>
            <p className="auth-subtitle">
              A few details and you're ready to verify your email.
            </p>

            <form className="auth-form" onSubmit={handleSubmit} noValidate>
              {error && (
                <div className="auth-error" role="alert">
                  {error}
                </div>
              )}

              <div className="auth-form-inp">
                <div className="first">
                  <label className="auth-label" htmlFor="signup-first-name">
                    First name
                  </label>
                  <div className="auth-input-wrap">
                    <UserRound size={18} aria-hidden="true" />
                    <input
                      id="signup-first-name"
                      type="text"
                      autoComplete="given-name"
                      placeholder="Enter your first name"
                      value={firstName}
                      onChange={(event) => {
                        setFirstName(event.target.value);
                        clearFieldError("first_name");
                      }}
                      aria-invalid={Boolean(fieldErrors.first_name)}
                      required
                    />
                  </div>
                  {fieldErrors.first_name && (
                    <small className="auth-field-error" role="alert">
                      {fieldErrors.first_name}
                    </small>
                  )}

                  <label className="auth-label" htmlFor="signup-last-name">
                    Last name
                  </label>
                  <div className="auth-input-wrap">
                    <UserRound size={18} aria-hidden="true" />
                    <input
                      id="signup-last-name"
                      type="text"
                      autoComplete="family-name"
                      placeholder="Enter your last name"
                      value={lastName}
                      onChange={(event) => {
                        setLastName(event.target.value);
                        clearFieldError("last_name");
                      }}
                      aria-invalid={Boolean(fieldErrors.last_name)}
                      required
                    />
                  </div>
                  {fieldErrors.last_name && (
                    <small className="auth-field-error" role="alert">
                      {fieldErrors.last_name}
                    </small>
                  )}

                  <label className="auth-label" htmlFor="signup-email">
                    Email address
                  </label>
                  <div className="auth-input-wrap">
                    <Mail size={18} aria-hidden="true" />
                    <input
                      id="signup-email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(event) => {
                        setEmail(event.target.value);
                        clearFieldError("email");
                      }}
                      aria-invalid={Boolean(fieldErrors.email)}
                      required
                    />
                  </div>
                  {fieldErrors.email && (
                    <small className="auth-field-error" role="alert">
                      {fieldErrors.email}
                    </small>
                  )}
                </div>

                <div className="second">
                  <label className="auth-label" htmlFor="signup-username">
                    Username
                  </label>
                  <div className="auth-input-wrap">
                    <AtSign size={18} aria-hidden="true" />
                    <input
                      id="signup-username"
                      type="text"
                      autoComplete="username"
                      placeholder="Choose a username"
                      value={username}
                      onChange={(event) => {
                        setUsername(event.target.value);
                        clearFieldError("username");
                      }}
                      aria-invalid={Boolean(fieldErrors.username)}
                      required
                    />
                  </div>
                  {fieldErrors.username && (
                    <small className="auth-field-error" role="alert">
                      {fieldErrors.username}
                    </small>
                  )}

                  <label className="auth-label" htmlFor="signup-password">
                    Password{" "}
                    <span className="auth-label-hint">
                      At least 8 characters
                    </span>
                  </label>
                  <div className="auth-input-wrap">
                    <LockKeyhole size={18} aria-hidden="true" />
                    <input
                      id="signup-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      placeholder="Create a password"
                      value={password}
                      onChange={(event) => {
                        setPassword(event.target.value);
                        clearFieldError("password");
                      }}
                      aria-invalid={Boolean(fieldErrors.password)}
                      required
                    />
                    <button
                      className="auth-input-action"
                      type="button"
                      onClick={() => setShowPassword((value) => !value)}
                      aria-label={
                        showPassword ? "Hide password" : "Show password"
                      }
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  {fieldErrors.password && (
                    <small className="auth-field-error" role="alert">
                      {fieldErrors.password}
                    </small>
                  )}

                  <label
                    className="auth-label"
                    htmlFor="signup-confirm-password"
                  >
                    Confirm password
                  </label>
                  <div className="auth-input-wrap">
                    <LockKeyhole size={18} aria-hidden="true" />
                    <input
                      id="signup-confirm-password"
                      type={showConfirmPassword ? "text" : "password"}
                      autoComplete="new-password"
                      placeholder="Enter your password again"
                      value={confirmPassword}
                      onChange={(event) => {
                        setConfirmPassword(event.target.value);
                        clearFieldError("confirm_password");
                      }}
                      aria-invalid={Boolean(fieldErrors.confirm_password)}
                      required
                    />
                    <button
                      className="auth-input-action"
                      type="button"
                      onClick={() => setShowConfirmPassword((value) => !value)}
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
                </div>
              </div>

              <button
                className="auth-submit"
                type="submit"
                disabled={submitting}
              >
                {submitting ? "Creating account…" : "Create account"}
                {!submitting && <ArrowRight size={18} />}
              </button>
            </form>

            <p className="auth-switch">
              Already have an account? <Link to="/sign-in">Sign in</Link>
            </p>
          </div>
        </section>
      </section>
      <footer className="auth-footer">
        <span>© {new Date().getFullYear()} Chatterly</span>
        <span>Made for meaningful connections</span>
      </footer>
    </main>
  );
}
