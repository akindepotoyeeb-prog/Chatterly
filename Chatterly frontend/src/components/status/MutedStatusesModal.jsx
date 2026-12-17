import { useEffect, useState } from "react";
import { BellOff, Volume2 } from "lucide-react";
import Modal from "../common/Modal.jsx";
import Avatar from "../common/Avatar.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import {
  getMutedStatusUsers,
  unmuteUserStatuses,
} from "../../services/statusService.js";

export default function MutedStatusesModal({ open, onClose, onChanged }) {
  const { showToast } = useToast();
  const [mutedList, setMutedList] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    getMutedStatusUsers()
      .then((res) => {
        if (!cancelled) setMutedList(res.results);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  async function handleUnmute(user) {
    if (!user?.id || busyId === user.id) return;
    setBusyId(user.id);
    try {
      await unmuteUserStatuses(user.id);
      setMutedList((prev) => prev.filter((item) => item.user.id !== user.id));
      showToast(`Unmuted @${user.username}'s statuses.`, "success");
      onChanged?.();
    } catch (err) {
      showToast(err?.message || "Could not unmute user.", "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Modal open={open} title="Muted status updates" onClose={onClose}>
      <div className="discovery-modal-body">
        <div className="discovery-privacy-box">
          <BellOff size={18} />
          <div>
            <strong>How muting statuses works</strong>
            <p>
              Muted friends remain in your friends list and can still chat with
              you normally, but their new status updates are hidden from your
              main feed.
            </p>
          </div>
        </div>

        {loading ? (
          <p className="drawer-muted">Loading muted users…</p>
        ) : mutedList.length === 0 ? (
          <p className="discovery-empty-text">
            You haven&apos;t muted any friends&apos; statuses.
          </p>
        ) : (
          <div className="discovery-match-list">
            {mutedList.map((entry) => (
              <div className="discovery-match-row" key={entry.id}>
                <Avatar
                  name={entry.user.displayName}
                  src={entry.user.profile_picture}
                  size="md"
                />
                <div className="discovery-match-info">
                  <strong>{entry.user.displayName}</strong>
                  <span>@{entry.user.username}</span>
                </div>
                <button
                  type="button"
                  className="secondary-action"
                  disabled={busyId === entry.user.id}
                  onClick={() => handleUnmute(entry.user)}
                >
                  <Volume2 size={14} />
                  {busyId === entry.user.id ? "Unmuting…" : "Unmute"}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}