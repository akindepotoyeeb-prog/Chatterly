import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Lock,
  Pause,
  Play,
  Send,
  Smile,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import Avatar from "../common/Avatar.jsx";
import StatusAudiencePicker from "./StatusAudiencePicker.jsx";
import { useChatUI } from "../../context/ChatContext.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import { resolveMediaUrl } from "../../services/api.js";
import {
  ALLOWED_STATUS_REACTION_EMOJIS,
  deleteStatus,
  getStatusViewers,
  muteUserStatuses,
  reactToStatus,
  recordStatusView,
  removeStatusReaction,
  replyToStatus,
  unmuteUserStatuses,
  updateStatusAudience,
} from "../../services/statusService.js";

const IMAGE_TEXT_DURATION_MS = 5000;

function formatRelativeTime(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function StatusViewerModal({
  viewerState,
  onClose,
  onStatusMutated,
}) {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { openChat } = useChatUI();

  const [groups, setGroups] = useState(viewerState?.groups || []);
  const [groupIndex, setGroupIndex] = useState(viewerState?.groupIndex || 0);
  const [statusIndex, setStatusIndex] = useState(viewerState?.statusIndex || 0);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);

  // Reply & Reaction state
  const [replyText, setReplyText] = useState("");
  const [sendingReply, setSendingReply] = useState(false);
  const [reacting, setReacting] = useState(false);
  const [showEmojiTray, setShowEmojiTray] = useState(false);

  // Owner-only drawers (Viewers list & Audience editor)
  const [viewersOpen, setViewersOpen] = useState(false);
  const [viewers, setViewers] = useState([]);
  const [loadingViewers, setLoadingViewers] = useState(false);

  const [audienceOpen, setAudienceOpen] = useState(false);
  const [audienceDraft, setAudienceDraft] = useState({
    privacy_type: "my_friends",
    excluded_user_ids: [],
    included_user_ids: [],
  });
  const [savingAudience, setSavingAudience] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [mutingUser, setMutingUser] = useState(false);

  const videoRef = useRef(null);
  const recordedIdsRef = useRef(new Set());
  const [replyInputFocused, setReplyInputFocused] = useState(false);


  const activeGroup = groups[groupIndex] || null;
  const activeStatus = activeGroup?.statuses?.[statusIndex] || null;
  const isOwn = Boolean(activeStatus?.is_own || viewerState?.isOwnGroup);

  const isOverlayPaused =
    paused ||
    viewersOpen ||
    audienceOpen ||
    showEmojiTray ||
    sendingReply ||
    deleting ||
    replyInputFocused;

  const goNext = useCallback(() => {
    setProgress(0);
    setViewersOpen(false);
    setAudienceOpen(false);
    setShowEmojiTray(false);

    if (!activeGroup) {
      onClose();
      return;
    }

    if (statusIndex + 1 < activeGroup.statuses.length) {
      setStatusIndex((prev) => prev + 1);
      return;
    }

    if (groupIndex + 1 < groups.length) {
      setGroupIndex((prev) => prev + 1);
      setStatusIndex(0);
      return;
    }

    onClose();
  }, [activeGroup, statusIndex, groupIndex, groups.length, onClose]);

  const goPrev = useCallback(() => {
    setProgress(0);
    setViewersOpen(false);
    setAudienceOpen(false);
    setShowEmojiTray(false);

    if (statusIndex > 0) {
      setStatusIndex((prev) => prev - 1);
      return;
    }

    if (groupIndex > 0) {
      const prevGroup = groups[groupIndex - 1];
      setGroupIndex((prev) => prev - 1);
      setStatusIndex(Math.max(0, (prevGroup?.statuses?.length || 1) - 1));
    } else {
      setProgress(0);
    }
  }, [statusIndex, groupIndex, groups]);

  // Lock page scroll while viewer is open & bind keyboard shortcuts
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        if (viewersOpen || audienceOpen || showEmojiTray) {
          setViewersOpen(false);
          setAudienceOpen(false);
          setShowEmojiTray(false);
        } else {
          onClose();
        }
      } else if (
        !replyInputFocused &&
        !viewersOpen &&
        !audienceOpen
      ) {
        if (e.key === "ArrowRight") goNext();
        else if (e.key === "ArrowLeft") goPrev();
        else if (e.key === " ") {
          e.preventDefault();
          setPaused((p) => !p);
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
    }, [goNext, goPrev, onClose, viewersOpen, audienceOpen, showEmojiTray, replyInputFocused]);


  // Record view idempotently when viewing a friend's status
  useEffect(() => {
    if (!activeStatus || isOwn) return;
    if (recordedIdsRef.current.has(activeStatus.id)) return;
    recordedIdsRef.current.add(activeStatus.id);

    void recordStatusView(activeStatus.id)
      .then((res) => {
        if (res.recorded) {
          onStatusMutated?.();
        }
      })
      .catch(() => {});
  }, [activeStatus, isOwn, onStatusMutated]);

  // Auto-progression timer for text and image statuses
  useEffect(() => {
    if (!activeStatus || activeStatus.status_type === "video") return undefined;
    if (isOverlayPaused) return undefined;

    const tickMs = 50;
    const step = (tickMs / IMAGE_TEXT_DURATION_MS) * 100;
    const interval = window.setInterval(() => {
      setProgress((prev) => {
        if (prev + step >= 100) {
          window.clearInterval(interval);
          window.setTimeout(() => goNext(), 0);
          return 100;
        }
        return prev + step;
      });
    }, tickMs);

    return () => window.clearInterval(interval);
  }, [activeStatus, isOverlayPaused, goNext]);

  // Sync video play/pause state
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || activeStatus?.status_type !== "video") return;
    if (isOverlayPaused) {
      vid.pause();
    } else {
      void vid.play().catch(() => {});
    }
  }, [activeStatus, isOverlayPaused]);

  function updateLocalStatus(updatedStatus) {
    setGroups((prev) =>
      prev.map((g, gIdx) => {
        if (gIdx !== groupIndex) return g;
        return {
          ...g,
          statuses: g.statuses.map((s) =>
            s.id === updatedStatus.id ? updatedStatus : s,
          ),
        };
      }),
    );
  }

  async function handleReactionClick(emoji) {
    if (!activeStatus || isOwn || reacting) return;
    setReacting(true);
    try {
      const updated =
        activeStatus.my_reaction === emoji
          ? await removeStatusReaction(activeStatus.id)
          : await reactToStatus(activeStatus.id, emoji);
      updateLocalStatus(updated);
      setShowEmojiTray(false);
      onStatusMutated?.();
    } catch (err) {
      showToast(err?.message || "Could not update reaction.", "error");
    } finally {
      setReacting(false);
    }
  }

  async function handleReplySubmit(event) {
    event.preventDefault();
    const clean = replyText.trim();
    if (!clean || !activeStatus || isOwn || sendingReply) return;

    setSendingReply(true);
    try {
      const res = await replyToStatus(activeStatus.id, { content: clean });
      setReplyText("");
      setReplyInputFocused(false);
      showToast("Reply sent to private chat.", "success");
      onStatusMutated?.();
      onClose();
      if (res?.conversation_id) {
        openChat(res.conversation_id);
      }
      navigate("/app");
    } catch (err) {
      showToast(err?.message || "Could not send reply.", "error");
    } finally {
      setSendingReply(false);
    }
  }

  async function handleOpenViewers() {
    if (!activeStatus || !isOwn) return;
    setViewersOpen(true);
    setAudienceOpen(false);
    setLoadingViewers(true);
    try {
      const res = await getStatusViewers(activeStatus.id);
      setViewers(res.results);
    } catch (err) {
      showToast(err?.message || "Could not load viewers.", "error");
      setViewersOpen(false);
    } finally {
      setLoadingViewers(false);
    }
  }

  function handleOpenAudience() {
    if (!activeStatus || !isOwn) return;
    setAudienceOpen(true);
    setViewersOpen(false);
    setAudienceDraft({
      privacy_type: activeStatus.privacy_type || "my_friends",
      excluded_user_ids: (activeStatus.audience?.excluded_users || []).map(
        (u) => u.id,
      ),
      included_user_ids: (activeStatus.audience?.included_users || []).map(
        (u) => u.id,
      ),
    });
  }

  async function handleSaveAudience() {
    if (!activeStatus || !isOwn || savingAudience) return;
    if (
      audienceDraft.privacy_type === "only_share_with" &&
      audienceDraft.included_user_ids.length === 0
    ) {
      showToast("Select at least one friend for 'Only share with'.", "error");
      return;
    }

    setSavingAudience(true);
    try {
      const updated = await updateStatusAudience(activeStatus.id, audienceDraft);
      updateLocalStatus(updated);
      setAudienceOpen(false);
      showToast("Status audience updated.", "success");
      onStatusMutated?.();
    } catch (err) {
      showToast(err?.message || "Could not update audience.", "error");
    } finally {
      setSavingAudience(false);
    }
  }
  async function handleDeleteCurrentStatus() {
    if (!activeStatus || !isOwn || deleting) return;
    setDeleting(true);
    try {
      await deleteStatus(activeStatus.id);
      showToast("Status deleted.", "info");
      onStatusMutated?.();

      const remaining = activeGroup.statuses.filter(
        (s) => s.id !== activeStatus.id,
      );
      if (remaining.length === 0) {
        onClose();
        return;
      }

      setGroups((prev) =>
        prev.map((g, idx) =>
          idx === groupIndex ? { ...g, statuses: remaining } : g,
        ),
      );
      setStatusIndex((prev) => Math.min(prev, remaining.length - 1));
      setProgress(0);
    } catch (err) {
      showToast(err?.message || "Could not delete status.", "error");
    } finally {
      setDeleting(false);
    }
  }

  async function handleToggleMuteOwner() {
    if (!activeGroup?.user?.id || isOwn || mutingUser) return;
    setMutingUser(true);
    try {
      if (activeGroup.is_muted) {
        await unmuteUserStatuses(activeGroup.user.id);
        showToast(`Unmuted @${activeGroup.user.username}.`, "success");
      } else {
        await muteUserStatuses(activeGroup.user.id);
        showToast(`Muted @${activeGroup.user.username}'s statuses.`, "info");
      }
      setGroups((prev) =>
        prev.map((g, idx) =>
          idx === groupIndex ? { ...g, is_muted: !g.is_muted } : g,
        ),
      );
      onStatusMutated?.();
    } catch (err) {
      showToast(err?.message || "Could not update mute state.", "error");
    } finally {
      setMutingUser(false);
    }
  }

  if (!activeGroup || !activeStatus) return null;

  const owner = activeGroup.user;
  const resolvedMedia = resolveMediaUrl(activeStatus.media_url);

  return createPortal(
    <div
      className="status-viewer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${owner.displayName}'s status`}
    >
      <div className="status-viewer-card">
        {/* Top Progress Bars */}
        <div className="status-progress-track">
          {activeGroup.statuses.map((s, idx) => {
            const widthPct =
              idx < statusIndex ? 100 : idx === statusIndex ? progress : 0;
            return (
              <div className="status-progress-segment" key={s.id}>
                <div
                  className="status-progress-fill"
                  style={{ width: `${widthPct}%` }}
                />
              </div>
            );
          })}
        </div>

        {/* Top Header */}
        <header className="status-viewer-head">
          <div className="status-viewer-owner">
            <Avatar
              name={owner.displayName}
              src={owner.profile_picture}
              size="sm"
            />
            <div className="status-viewer-owner-copy">
              <strong>{isOwn ? "My status" : owner.displayName}</strong>
              <span>{formatRelativeTime(activeStatus.created_at)}</span>
            </div>
          </div>

          <div className="status-viewer-head-actions">
            <button
              type="button"
              className="status-viewer-icon-btn"
              onClick={() => setPaused((p) => !p)}
              aria-label={paused ? "Resume status" : "Pause status"}
              title={paused ? "Resume" : "Pause"}
            >
              {paused ? <Play size={16} /> : <Pause size={16} />}
            </button>

            {!isOwn && (
              <button
                type="button"
                className="status-viewer-icon-btn"
                disabled={mutingUser}
                onClick={handleToggleMuteOwner}
                aria-label={
                  activeGroup.is_muted ? "Unmute user statuses" : "Mute user statuses"
                }
                title={
                  activeGroup.is_muted ? "Unmute statuses" : "Mute statuses"
                }
              >
                {activeGroup.is_muted ? (
                  <Volume2 size={16} />
                ) : (
                  <VolumeX size={16} />
                )}
              </button>
            )}

            <button
              type="button"
              className="status-viewer-icon-btn"
              onClick={onClose}
              aria-label="Close status viewer"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {/* Story Stage */}
        <div className="status-viewer-stage">
          {/* Tap Left / Right Navigation Zones */}
          <button
            type="button"
            className="status-nav-zone status-nav-prev"
            onClick={goPrev}
            aria-label="Previous status"
          />
          <button
            type="button"
            className="status-nav-zone status-nav-next"
            onClick={goNext}
            aria-label="Next status"
          />

          {/* Desktop Prev / Next Arrows */}
          {(groupIndex > 0 || statusIndex > 0) && (
            <button
              type="button"
              className="status-arrow-btn is-prev"
              onClick={goPrev}
              aria-label="Previous"
            >
              <ChevronLeft size={18} />
            </button>
          )}
          <button
            type="button"
            className="status-arrow-btn is-next"
            onClick={goNext}
            aria-label="Next"
          >
            <ChevronRight size={18} />
          </button>

          {/* Media / Text Content */}
          {activeStatus.status_type === "text" && (
            <div
              className={`status-stage-text font-${activeStatus.font_style}`}
              style={{
                backgroundColor: activeStatus.background_color || "#0f172a",
              }}
            >
              <p>{activeStatus.text_content}</p>
            </div>
          )}

          {activeStatus.status_type === "image" && resolvedMedia && (
            <div className="status-stage-media">
              <img
                src={resolvedMedia}
                alt={activeStatus.text_content || "Status photo"}
              />
              {activeStatus.text_content && (
                <div className="status-stage-caption">
                  {activeStatus.text_content}
                </div>
              )}
            </div>
          )}

          {activeStatus.status_type === "video" && resolvedMedia && (
            <div className="status-stage-media">
              <video
                ref={videoRef}
                src={resolvedMedia}
                autoPlay
                playsInline
                onTimeUpdate={(e) => {
                  const el = e.currentTarget;
                  if (el.duration > 0) {
                    setProgress(
                      Math.min(100, (el.currentTime / el.duration) * 100),
                    );
                  }
                }}
                onEnded={goNext}
              />
              {activeStatus.text_content && (
                <div className="status-stage-caption">
                  {activeStatus.text_content}
                </div>
              )}
            </div>
          )}

          {/* Reaction Summary Pills (Visible on Stage) */}
          {activeStatus.reaction_summary?.length > 0 && (
            <div className="status-reaction-pills">
              {activeStatus.reaction_summary.map((item) => (
                <span className="status-reaction-pill" key={item.emoji}>
                  {item.emoji} {item.count}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Bottom Footer: Owner Controls vs. Viewer Reply + Reaction Bar */}
        {isOwn ? (
          <footer className="status-viewer-owner-bar">
            <button
              type="button"
              className="status-owner-pill-btn"
              onClick={handleOpenViewers}
            >
              <Eye size={15} />
              <span>
                {activeStatus.views_count ?? 0} view
                {(activeStatus.views_count ?? 0) === 1 ? "" : "s"}
              </span>
            </button>

            <button
              type="button"
              className="status-owner-pill-btn"
              onClick={handleOpenAudience}
            >
              <Lock size={14} />
              <span>Audience</span>
            </button>

            <button
              type="button"
              className="status-owner-pill-btn is-danger"
              disabled={deleting}
              onClick={handleDeleteCurrentStatus}
            >
              <Trash2 size={14} />
              <span>{deleting ? "Deleting…" : "Delete"}</span>
            </button>
          </footer>
        ) : (
          <footer className="status-viewer-reply-bar">
            {showEmojiTray && (
              <div className="status-emoji-tray" role="group" aria-label="React to status">
                {ALLOWED_STATUS_REACTION_EMOJIS.map((emoji) => {
                  const selected = activeStatus.my_reaction === emoji;
                  return (
                    <button
                      key={emoji}
                      type="button"
                      disabled={reacting}
                      className={`status-emoji-btn ${selected ? "is-selected" : ""}`}
                      onClick={() => handleReactionClick(emoji)}
                    >
                      {emoji}
                    </button>
                  );
                })}
              </div>
            )}

            <form className="status-reply-form" onSubmit={handleReplySubmit}>
              <button
                type="button"
                className="status-viewer-icon-btn"
                onClick={() => setShowEmojiTray((prev) => !prev)}
                aria-label="React with emoji"
                title="React"
              >
                {activeStatus.my_reaction ? (
                  <span style={{ fontSize: "1.15rem" }}>
                    {activeStatus.my_reaction}
                  </span>
                ) : (
                  <Smile size={18} />
                )}
              </button>

              <input
                type="text"
                value={replyText}
                onFocus={() => {
                  setReplyInputFocused(true);
                }}
                onBlur={() => {
                  setReplyInputFocused(false);
                }}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder={`Reply privately to ${owner.displayName}…`}
                maxLength={2000}
                disabled={sendingReply}
              />

              <button
                type="submit"
                className="status-reply-send"
                disabled={!replyText.trim() || sendingReply}
                aria-label="Send reply"
              >
                <Send size={16} />
              </button>
            </form>
          </footer>
        )}

        {/* Owner-Only Viewers Bottom Sheet */}
        {isOwn && viewersOpen && (
          <div className="status-viewer-sheet" role="region" aria-label="Status viewers">
            <div className="status-sheet-head">
              <h4>Viewed by ({viewers.length})</h4>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setViewersOpen(false)}
                aria-label="Close viewers list"
              >
                <X size={17} />
              </button>
            </div>

            <div className="status-sheet-body">
              {loadingViewers ? (
                <p className="drawer-muted">Loading viewers…</p>
              ) : viewers.length === 0 ? (
                <p className="drawer-muted">
                  No views yet. When friends view this status, they will appear
                  here.
                </p>
              ) : (
                viewers.map((entry) => (
                  <div className="status-viewer-row" key={entry.viewer.id}>
                    <Avatar
                      name={entry.viewer.displayName}
                      src={entry.viewer.profile_picture}
                      size="sm"
                    />
                    <div className="status-viewer-row-copy">
                      <strong>{entry.viewer.displayName}</strong>
                      <span>@{entry.viewer.username}</span>
                    </div>
                    <time>{formatRelativeTime(entry.viewed_at)}</time>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Owner-Only Audience Editor Bottom Sheet */}
        {isOwn && audienceOpen && (
          <div className="status-viewer-sheet" role="region" aria-label="Edit status audience">
            <div className="status-sheet-head">
              <h4>Edit status audience</h4>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setAudienceOpen(false)}
                aria-label="Close audience editor"
              >
                <X size={17} />
              </button>
            </div>

            <div className="status-sheet-body">
              <StatusAudiencePicker
                privacyType={audienceDraft.privacy_type}
                excludedUserIds={audienceDraft.excluded_user_ids}
                includedUserIds={audienceDraft.included_user_ids}
                onChange={setAudienceDraft}
                disabled={savingAudience}
              />

              <div className="status-composer-actions" style={{ marginTop: 10 }}>
                <button
                  type="button"
                  className="secondary-action"
                  onClick={() => setAudienceOpen(false)}
                  disabled={savingAudience}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary-action"
                  disabled={savingAudience}
                  onClick={handleSaveAudience}
                >
                  {savingAudience ? "Saving…" : "Save audience"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

