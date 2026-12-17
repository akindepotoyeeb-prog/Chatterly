import { Plus } from "lucide-react";
import Avatar from "../common/Avatar.jsx";

export default function StatusRingAvatar({
  name = "",
  src = null,
  hasStatuses = true,
  hasUnviewed = false,
  showAddBadge = false,
}) {
  const ringClass = !hasStatuses
    ? "is-empty"
    : hasUnviewed
      ? "is-unviewed"
      : "is-viewed";

  return (
    <span className={`status-ring-wrap ${ringClass}`}>
      <span className="status-ring-inner">
        <Avatar name={name} src={src} size="md" />
      </span>
      {showAddBadge && (
        <span className="status-ring-plus" aria-hidden="true">
          <Plus size={13} strokeWidth={2.75} />
        </span>
      )}
    </span>
  );
}
