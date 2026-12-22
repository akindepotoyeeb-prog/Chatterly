import { useMemo, useState } from "react";
import { Check, Forward, Search, Send } from "lucide-react";
import Modal from "../common/Modal.jsx";
import Avatar from "../common/Avatar.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import {
  MESSAGE_TYPE_LABELS,
  forwardMessageRest,
} from "../../services/messageService.js";

const MAX_FORWARD_TARGETS = 20;

export default function ForwardMessageModal({
  message,
  conversations,
  onClose,
  onForwarded,
}) {
  const { showToast } = useToast();
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  const filteredConversations = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return conversations || [];
    return (conversations || []).filter((c) =>
      String(c.displayTitle || "").toLowerCase().includes(q),
    );
  }, [conversations, query]);

  if (!message) return null;

  function toggleConversation(id) {
    if (submitting) return;
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_FORWARD_TARGETS) {
        showToast(
          `You can forward to at most ${MAX_FORWARD_TARGETS} chats at once.`,
          "error",
        );
        return prev;
      }
      return [...prev, id];
    });
  }

  async function handleConfirm() {
    if (selectedIds.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const res = await forwardMessageRest(message.id, selectedIds);
      showToast(
        `Forwarded to ${res.count} conversation${res.count === 1 ? "" : "s"}.`,
        "success",
      );
      onForwarded?.(res.results);
      onClose();
    } catch (err) {
      showToast(err?.message || "Could not forward message.", "error");
    } finally {
      setSubmitting(false);
    }
  }

  const previewText =
    message.content ||
    MESSAGE_TYPE_LABELS[message.message_type] ||
    "Attachment";

  return (
    <Modal
      open={Boolean(message)}
      title="Forward message"
      onClose={() => !submitting && onClose()}
    >
      <div className="forward-modal-body">
        <div className="forward-preview-card">
          <Forward size={15} />
          <div>
            <strong>{message.sender_name}</strong>
            <p>{previewText}</p>
          </div>
        </div>

        <label className="workspace-search" style={{ width: "100%", marginBottom: 0 }}>
          <Search size={16} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations…"
            disabled={submitting}
          />
        </label>

        <div className="forward-conv-list">
          {filteredConversations.map((conv) => {
            const selected = selectedIds.includes(conv.id);
            return (
              <button
                key={conv.id}
                type="button"
                className={`forward-conv-row ${selected ? "is-selected" : ""}`}
                onClick={() => toggleConversation(conv.id)}
                disabled={submitting}
              >
                <Avatar
                  name={conv.displayTitle}
                  src={conv.displayAvatar}
                  size="sm"
                />
                <div className="forward-conv-copy">
                  <strong>{conv.displayTitle}</strong>
                  <small>
                    {conv.type === "group"
                      ? `Group · ${conv.participants?.length || 0} members`
                      : "Direct chat"}
                  </small>
                </div>
                <span className="forward-check-box" aria-hidden="true">
                  {selected && <Check size={13} />}
                </span>
              </button>
            );
          })}
          {filteredConversations.length === 0 && (
            <p className="drawer-muted">No matching conversations.</p>
          )}
        </div>

        <div className="status-composer-actions">
          <button
            type="button"
            className="secondary-action"
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </button>
          <button
            type="button"
            className="primary-action"
            disabled={selectedIds.length === 0 || submitting}
            onClick={handleConfirm}
          >
            <Send size={14} />
            {submitting
              ? "Forwarding…"
              : `Forward (${selectedIds.length})`}
          </button>
        </div>
      </div>
    </Modal>
  );
}


