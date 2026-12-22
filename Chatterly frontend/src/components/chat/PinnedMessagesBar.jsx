import { useState } from "react";
import { ChevronDown, ChevronUp, Pin, X } from "lucide-react";
import { MESSAGE_TYPE_LABELS } from "../../services/messageService.js";

export default function PinnedMessagesBar({
  pins,
  canManagePins,
  onJumpToMessage,
  onUnpin,
}) {
  const [expanded, setExpanded] = useState(false);

  if (!Array.isArray(pins) || pins.length === 0) return null;

  const latest = pins[0];
  const latestText =
    latest.message?.content ||
    MESSAGE_TYPE_LABELS[latest.message?.message_type] ||
    "Pinned message";

  return (
    <div className="pinned-messages-bar">
      <div className="pinned-bar-main">
        <button
          type="button"
          className="pinned-bar-jump"
          onClick={() => onJumpToMessage(latest.message?.id)}
        >
          <Pin size={14} />
          <div className="pinned-bar-copy">
            <strong>
              Pinned message {pins.length > 1 ? `(${pins.length})` : ""}
            </strong>
            <span>{latestText}</span>
          </div>
        </button>

        <div className="pinned-bar-actions">
          {pins.length > 1 && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => setExpanded((prev) => !prev)}
              aria-label={expanded ? "Collapse pinned list" : "Show all pinned messages"}
            >
              {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
          )}
          {canManagePins && pins.length === 1 && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => onUnpin(latest.message?.id)}
              aria-label="Unpin message"
              title="Unpin"
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      {expanded && pins.length > 1 && (
        <div className="pinned-dropdown-list">
          {pins.map((item) => {
            const text =
              item.message?.content ||
              MESSAGE_TYPE_LABELS[item.message?.message_type] ||
              "Pinned message";
            return (
              <div className="pinned-dropdown-row" key={item.id}>
                <button
                  type="button"
                  className="pinned-dropdown-jump"
                  onClick={() => {
                    setExpanded(false);
                    onJumpToMessage(item.message?.id);
                  }}
                >
                  <strong>{item.message?.sender_name}</strong>
                  <span>{text}</span>
                </button>
                {canManagePins && (
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => onUnpin(item.message?.id)}
                    aria-label="Unpin message"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}


