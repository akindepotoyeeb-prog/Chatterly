import { useState } from "react";
import { Flag, Send } from "lucide-react";
import Modal from "./Modal.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import { submitAbuseReportRest } from "../../services/securityService.js";

const REPORT_CATEGORIES = [
  { id: "spam", label: "Spam or unwanted messages" },
  { id: "harassment", label: "Harassment or bullying" },
  { id: "impersonation", label: "Impersonation" },
  { id: "inappropriate", label: "Inappropriate or harmful content" },
  { id: "scam", label: "Fraud or scam" },
  { id: "other", label: "Other" },
];

export default function ReportModal({ target, onClose }) {
  const { showToast } = useToast();
  const [category, setCategory] = useState("spam");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (!target) return null;

  const isMessage = Boolean(target.messageId);

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await submitAbuseReportRest({
        reportedUserId: target.userId || null,
        reportedMessageId: target.messageId || null,
        category,
        description,
      });
      showToast("Report submitted to Chatterly safety team.", "success");
      setDescription("");
      onClose();
    } catch (err) {
      showToast(err?.message || "Could not submit report.", "error");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={Boolean(target)}
      title={isMessage ? "Report message" : `Report ${target.label || "user"}`}
      onClose={() => !submitting && onClose()}
    >
      <form className="status-composer-form" onSubmit={handleSubmit}>
        <div className="discovery-privacy-box">
          <Flag size={18} />
          <div>
            <strong>Privacy-respecting abuse reporting</strong>
            <p>
              End-to-end encrypted message contents are never decrypted on the server.
              Only the metadata reference and your report details are sent for review.
            </p>
          </div>
        </div>

        <label className="discovery-label">
          <span>Reason</span>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            disabled={submitting}
          >
            {REPORT_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>

        <label className="discovery-label">
          <span>Additional context (optional)</span>
          <textarea
            rows={3}
            maxLength={1000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe what happened..."
            disabled={submitting}
          />
        </label>

        <div className="status-composer-actions">
          <button
            type="button"
            className="secondary-action"
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </button>
          <button type="submit" className="primary-action" disabled={submitting}>
            <Send size={14} />
            {submitting ? "Submitting…" : "Submit report"}
          </button>
        </div>
      </form>
    </Modal>
  );
}