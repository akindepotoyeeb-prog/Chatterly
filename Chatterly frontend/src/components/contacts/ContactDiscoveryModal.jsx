import { useMemo, useState } from "react";
import {
  BookUser,
  Check,
  Clock,
  Info,
  MessageCircle,
  Search,
  ShieldCheck,
  Smartphone,
  UserPlus,
  X,
} from "lucide-react";
import Modal from "../common/Modal.jsx";
import Avatar from "../common/Avatar.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import {
  acceptFriendRequest,
  cancelFriendRequest,
  discoverContacts,
  sendFriendRequest,
} from "../../services/friendService.js";

const MAX_DISCOVERY_ITEMS = 100;

/**
 * Normalizes a Nigerian or international phone string for matching.
 * Strips spaces, dashes, and parentheses; preserves leading '+' or local '0'.
 */
function normalizePhone(raw) {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[\s().-]+/g, "");
  if (!cleaned) return "";
  if (/^\+?\d{7,15}$/.test(cleaned)) {
    return cleaned;
  }
  return "";
}

/**
 * Parses comma-, semicolon-, or newline-separated emails and phone numbers
 * into deduplicated arrays capped at 100 total items.
 */
function parseManualEntries(rawText) {
  const tokens = String(rawText || "")
    .split(/[\n,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);

  const emailSet = new Set();
  const phoneSet = new Set();

  for (const token of tokens) {
    if (emailSet.size + phoneSet.size >= MAX_DISCOVERY_ITEMS) break;

    if (token.includes("@")) {
      const lower = token.toLowerCase();
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower)) {
        emailSet.add(lower);
      }
    } else {
      const phone = normalizePhone(token);
      if (phone) {
        phoneSet.add(phone);
      }
    }
  }

  return {
    emails: Array.from(emailSet),
    phone_numbers: Array.from(phoneSet),
  };
}

export default function ContactDiscoveryModal({
  open,
  onClose,
  onActionSuccess,
  onStartChat,
  incomingByUserId,
  outgoingByUserId,
}) {
  const toast = useToast();

  const supportsContactPicker =
    typeof navigator !== "undefined" &&
    "contacts" in navigator &&
    typeof navigator.contacts?.select === "function";

  const [consentGiven, setConsentGiven] = useState(false);
  const [manualInput, setManualInput] = useState("");
  const [pickedSummary, setPickedSummary] = useState({
    emails: [],
    phone_numbers: [],
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [matches, setMatches] = useState(null);
  const [busyIds, setBusyIds] = useState({});

  const parsedManual = useMemo(
    () => parseManualEntries(manualInput),
    [manualInput],
  );

  const combinedPayload = useMemo(() => {
    const emailSet = new Set([
      ...pickedSummary.emails,
      ...parsedManual.emails,
    ]);
    const phoneSet = new Set([
      ...pickedSummary.phone_numbers,
      ...parsedManual.phone_numbers,
    ]);

    const emails = Array.from(emailSet).slice(0, MAX_DISCOVERY_ITEMS);
    const remaining = Math.max(0, MAX_DISCOVERY_ITEMS - emails.length);
    const phone_numbers = Array.from(phoneSet).slice(0, remaining);

    return { emails, phone_numbers };
  }, [pickedSummary, parsedManual]);

  const totalItems =
    combinedPayload.emails.length + combinedPayload.phone_numbers.length;

  function resetAndClose() {
    setManualInput("");
    setPickedSummary({ emails: [], phone_numbers: [] });
    setMatches(null);
    setError("");
    setConsentGiven(false);
    onClose();
  }

  async function handlePickDeviceContacts() {
    if (!supportsContactPicker) return;
    if (!consentGiven) {
      setError("Please confirm permission before accessing device contacts.");
      return;
    }

    setError("");
    try {
      const selected = await navigator.contacts.select(["email", "tel"], {
        multiple: true,
      });

      const emailSet = new Set();
      const phoneSet = new Set();

      for (const contact of selected || []) {
        for (const em of contact.email || []) {
          const lower = String(em).trim().toLowerCase();
          if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower)) {
            emailSet.add(lower);
          }
        }
        for (const tel of contact.tel || []) {
          const phone = normalizePhone(tel);
          if (phone) phoneSet.add(phone);
        }
      }

      const emails = Array.from(emailSet).slice(0, MAX_DISCOVERY_ITEMS);
      const remaining = Math.max(0, MAX_DISCOVERY_ITEMS - emails.length);
      const phone_numbers = Array.from(phoneSet).slice(0, remaining);

      setPickedSummary({ emails, phone_numbers });
      toast.showToast(
        `Prepared ${emails.length + phone_numbers.length} contact identifier(s).`,
        "info",
      );
    } catch (err) {
      if (err?.name !== "AbortError") {
        setError("Could not read contacts from this browser.");
      }
    }
  }

  async function handleDiscover(event) {
    event.preventDefault();
    if (submitting) return;

    if (!consentGiven) {
      setError(
        "Please tick the permission checkbox before checking contacts.",
      );
      return;
    }

    if (totalItems === 0) {
      setError(
        "Enter or select at least one valid email address or phone number.",
      );
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      const res = await discoverContacts(combinedPayload);
      setMatches(res.results);
      // Wipe raw contact inputs immediately after matching so address book is never retained
      setManualInput("");
      setPickedSummary({ emails: [], phone_numbers: [] });
    } catch (err) {
      setError(err?.message || "Contact discovery failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSendRequest(person) {
    const key = `req-${person.id}`;
    if (busyIds[key]) return;
    setBusyIds((prev) => ({ ...prev, [key]: true }));
    try {
      const res = await sendFriendRequest(person.id);
      const nextStatus =
        res?.status === "accepted" ? "friends" : "outgoing_pending";
      setMatches((prev) =>
        (prev || []).map((item) =>
          item.id === person.id
            ? {
                ...item,
                relationship_status: nextStatus,
                request_id: res?.id || item.request_id,
              }
            : item,
        ),
      );
      toast.showToast(
        res?.detail || `Friend request sent to @${person.username}.`,
        "success",
      );
      await onActionSuccess?.();
    } catch (err) {
      toast.showToast(
        err?.message || "Could not send friend request.",
        "error",
      );
    } finally {
      setBusyIds((prev) => ({ ...prev, [key]: false }));
    }
  }

  async function handleAccept(person, reqId) {
    const key = `acc-${reqId}`;
    if (busyIds[key]) return;
    setBusyIds((prev) => ({ ...prev, [key]: true }));
    try {
      await acceptFriendRequest(reqId);
      setMatches((prev) =>
        (prev || []).map((item) =>
          item.id === person.id
            ? { ...item, relationship_status: "friends" }
            : item,
        ),
      );
      toast.showToast(`You and @${person.username} are now friends!`, "success");
      await onActionSuccess?.();
    } catch (err) {
      toast.showToast(err?.message || "Could not accept request.", "error");
    } finally {
      setBusyIds((prev) => ({ ...prev, [key]: false }));
    }
  }

  async function handleCancel(person, reqId) {
    const key = `can-${reqId}`;
    if (busyIds[key]) return;
    setBusyIds((prev) => ({ ...prev, [key]: true }));
    try {
      await cancelFriendRequest(reqId);
      setMatches((prev) =>
        (prev || []).map((item) =>
          item.id === person.id
            ? { ...item, relationship_status: "none", request_id: null }
            : item,
        ),
      );
      toast.showToast("Friend request cancelled.", "info");
      await onActionSuccess?.();
    } catch (err) {
      toast.showToast(err?.message || "Could not cancel request.", "error");
    } finally {
      setBusyIds((prev) => ({ ...prev, [key]: false }));
    }
  }

  return (
    <Modal
      open={open}
      title="Find friends from contacts"
      onClose={resetAndClose}
    >
      <div className="discovery-modal-body">
        <div className="discovery-privacy-box">
          <ShieldCheck size={19} />
          <div>
            <strong>How contact discovery protects your privacy</strong>
            <p>
              Chatterly hashes phone numbers and emails using keyed HMAC-SHA256
              to find people who opted into discovery. Your address book is
              never stored on our servers or saved in browser storage.
            </p>
          </div>
        </div>

        <label className="discovery-consent-row">
          <input
            type="checkbox"
            checked={consentGiven}
            onChange={(e) => {
              setConsentGiven(e.target.checked);
              setError("");
            }}
          />
          <span>
            I give permission to check these phone numbers and emails against
            Chatterly accounts.
          </span>
        </label>

        {supportsContactPicker ? (
          <div className="discovery-picker-box">
            <button
              type="button"
              className="secondary-action"
              onClick={handlePickDeviceContacts}
              disabled={!consentGiven}
            >
              <Smartphone size={15} /> Select from device contacts
            </button>
            {pickedSummary.emails.length + pickedSummary.phone_numbers.length >
              0 && (
              <small>
                Selected {pickedSummary.phone_numbers.length} phone(s) and{" "}
                {pickedSummary.emails.length} email(s) from device.
              </small>
            )}
          </div>
        ) : (
          <div className="discovery-unsupported-note">
            <Info size={15} />
            <span>
              Direct address-book access is not supported in this desktop
              browser. Paste phone numbers or emails below instead.
            </span>
          </div>
        )}

        <form className="discovery-form" onSubmit={handleDiscover}>
          <label className="discovery-label">
            <span>Emails or phone numbers (separated by commas or new lines)</span>
            <textarea
              rows={4}
              value={manualInput}
              onChange={(e) => {
                setManualInput(e.target.value);
                setError("");
              }}
              placeholder={"friend@example.com\n08012345678\n+2348098765432"}
              disabled={!consentGiven || submitting}
            />
          </label>

          <div className="discovery-count-bar">
            <span>
              Ready to check: <strong>{totalItems}</strong> /{" "}
              {MAX_DISCOVERY_ITEMS} max
            </span>
            <span>
              {combinedPayload.phone_numbers.length} phone(s) ·{" "}
              {combinedPayload.emails.length} email(s)
            </span>
          </div>

          {error && (
            <div className="auth-error" role="alert">
              {error}
            </div>
          )}

          <div className="discovery-actions">
            <button
              type="button"
              className="secondary-action"
              onClick={resetAndClose}
              disabled={submitting}
            >
              Close
            </button>
            <button
              type="submit"
              className="primary-action"
              disabled={submitting || !consentGiven || totalItems === 0}
            >
              <Search size={15} />
              {submitting ? "Checking contacts…" : "Find matching friends"}
            </button>
          </div>
        </form>

        {matches !== null && (
          <section className="discovery-results" aria-label="Discovery results">
            <div className="discovery-results-head">
              <h3>
                <BookUser size={16} />
                {matches.length === 0
                  ? "No matching Chatterly accounts found"
                  : `${matches.length} matching account${matches.length === 1 ? "" : "s"} found`}
              </h3>
            </div>

            {matches.length === 0 ? (
              <p className="discovery-empty-text">
                None of the checked contacts matched an account with discovery
                enabled.
              </p>
            ) : (
              <div className="discovery-match-list">
                {matches.map((person) => {
                  const status = person.relationship_status;
                  const incId =
                    person.request_id || incomingByUserId?.get(person.id);
                  const outId =
                    person.request_id || outgoingByUserId?.get(person.id);

                  return (
                    <div className="discovery-match-row" key={person.id}>
                      <Avatar
                        name={person.displayName}
                        src={person.profile_picture}
                        size="md"
                        online={person.is_online}
                      />

                      <div className="discovery-match-info">
                        <strong>{person.displayName}</strong>
                        <span>@{person.username}</span>
                      </div>

                      {status === "friends" && (
                        <button
                          type="button"
                          className="primary-action"
                          onClick={() => {
                            resetAndClose();
                            onStartChat?.(person);
                          }}
                        >
                          <MessageCircle size={14} /> Message
                        </button>
                      )}

                      {status === "none" && (
                        <button
                          type="button"
                          className="primary-action"
                          disabled={busyIds[`req-${person.id}`]}
                          onClick={() => handleSendRequest(person)}
                        >
                          <UserPlus size={14} />
                          {busyIds[`req-${person.id}`] ? "Sending…" : "Add"}
                        </button>
                      )}

                      {status === "incoming_pending" && incId && (
                        <button
                          type="button"
                          className="primary-action"
                          disabled={busyIds[`acc-${incId}`]}
                          onClick={() => handleAccept(person, incId)}
                        >
                          <Check size={14} /> Accept
                        </button>
                      )}

                      {status === "outgoing_pending" &&
                        (outId ? (
                          <button
                            type="button"
                            className="secondary-action"
                            disabled={busyIds[`can-${outId}`]}
                            onClick={() => handleCancel(person, outId)}
                          >
                            <X size={14} /> Cancel
                          </button>
                        ) : (
                          <span className="friends-status-neutral">
                            <Clock size={12} /> Sent
                          </span>
                        ))}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>
    </Modal>
  );
}

