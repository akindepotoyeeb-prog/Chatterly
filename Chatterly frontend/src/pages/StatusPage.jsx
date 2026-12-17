import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BellOff,
  ChevronDown,
  ChevronUp,
  CircleDashed,
  Eye,
  Plus,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";
import WorkspacePage from "./WorkspacePage.jsx";
import StatusRingAvatar from "../components/status/StatusRingAvatar.jsx";
import LoadingSkeleton from "../components/common/LoadingSkeleton.jsx";
import ErrorState from "../components/common/ErrorState.jsx";
import EmptyState from "../components/common/EmptyState.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useChatUI } from "../context/ChatContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import {
  getMyStatuses,
  getStatusFeed,
  muteUserStatuses,
  unmuteUserStatuses,
} from "../services/statusService.js";
import CreateStatusModal from "../components/status/CreateStatusModal.jsx";
import StatusViewerModal from "../components/status/StatusViewerModal.jsx";
import MutedStatusesModal from "../components/status/MutedStatusesModal.jsx";


import "../styles/status.css";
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

export default function StatusPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const { statusFeedVersion, setHasUnviewedStatuses } = useChatUI();

  const [myStatuses, setMyStatuses] = useState([]);
  const [feedGroups, setFeedGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showMuted, setShowMuted] = useState(false);
  const [busyMuteUserId, setBusyMuteUserId] = useState(null);

  // Hooks for Batch 5 (Composer Modal), Batch 6/7 (Full-Screen Viewer), and Batch 8 (Muted Modal)
  const [composerOpen, setComposerOpen] = useState(false);
  const [viewerState, setViewerState] = useState(null);
  const [mutedModalOpen, setMutedModalOpen] = useState(false);

  const loadStatuses = useCallback(async () => {
    try {
      const [mineRes, feedRes] = await Promise.all([
        getMyStatuses(),
        getStatusFeed({ includeMuted: true }),
      ]);
      setMyStatuses(mineRes.results);
      setFeedGroups(feedRes.results);
      setError("");

      const anyUnviewed = feedRes.results.some(
        (g) => !g.is_muted && g.has_unviewed,
      );
      setHasUnviewedStatuses(anyUnviewed);
    } catch (err) {
      setError(err?.message || "Unable to load status updates.");
    } finally {
      setLoading(false);
    }
  }, [setHasUnviewedStatuses]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getMyStatuses(), getStatusFeed({ includeMuted: true })])
      .then(([mineRes, feedRes]) => {
        if (cancelled) return;
        setMyStatuses(mineRes.results);
        setFeedGroups(feedRes.results);
        setError("");
        setHasUnviewedStatuses(
          feedRes.results.some((g) => !g.is_muted && g.has_unviewed),
        );
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err?.message || "Unable to load status updates.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [statusFeedVersion, setHasUnviewedStatuses]);

  function handleRetry() {
    setLoading(true);
    setError("");
    void loadStatuses();
  }

  const recentGroups = useMemo(
    () => feedGroups.filter((g) => !g.is_muted && g.has_unviewed),
    [feedGroups],
  );

  const viewedGroups = useMemo(
    () => feedGroups.filter((g) => !g.is_muted && !g.has_unviewed),
    [feedGroups],
  );

  const mutedGroups = useMemo(
    () => feedGroups.filter((g) => g.is_muted),
    [feedGroups],
  );

  const myDisplayName =
    `${user?.first_name || ""} ${user?.last_name || ""}`.trim() ||
    user?.username ||
    "My Status";

  const totalMyViews = useMemo(
    () => myStatuses.reduce((sum, s) => sum + (s.views_count || 0), 0),
    [myStatuses],
  );

  function openOwnViewer() {
    if (myStatuses.length === 0) {
      setComposerOpen(true);
      return;
    }
    setViewerState({
      groups: [
        {
          user: {
            id: user?.id,
            username: user?.username,
            first_name: user?.first_name,
            last_name: user?.last_name,
            displayName: myDisplayName,
            profile_picture: user?.profile_picture || user?.avatar || null,
          },
          is_muted: false,
          statuses: myStatuses,
          total_count: myStatuses.length,
          unviewed_count: 0,
          has_unviewed: false,
        },
      ],
      groupIndex: 0,
      statusIndex: 0,
      isOwnGroup: true,
    });
  }

  function openFriendViewer(groupList, groupIndex) {
    setViewerState({
      groups: groupList,
      groupIndex,
      statusIndex: 0,
      isOwnGroup: false,
    });
  }

  async function handleToggleMuteUser(targetUser, currentlyMuted) {
    if (!targetUser?.id || busyMuteUserId === targetUser.id) return;
    setBusyMuteUserId(targetUser.id);
    try {
      if (currentlyMuted) {
        await unmuteUserStatuses(targetUser.id);
        showToast(`Unmuted @${targetUser.username}'s statuses.`, "success");
      } else {
        await muteUserStatuses(targetUser.id);
        showToast(`Muted @${targetUser.username}'s statuses.`, "info");
      }
      await loadStatuses();
    } catch (err) {
      showToast(err?.message || "Could not update mute preference.", "error");
    } finally {
      setBusyMuteUserId(null);
    }
  }

  // Keep references active until Batches 5, 6 & 8 mount modals
  
  // void viewerState;
  // void mutedModalOpen;

  CreateStatusModal
  return (
    <WorkspacePage
      title="Status"
      subtitle="Share text, photo, and video updates that disappear after 24 hours"
      active="/app/status"
      actions={
        <div className="status-header-actions">
          <button
            type="button"
            className="secondary-action"
            onClick={() => setMutedModalOpen(true)}
          >
            <BellOff size={15} /> Muted ({mutedGroups.length})
          </button>
          <button
            type="button"
            className="primary-action"
            onClick={() => setComposerOpen(true)}
          >
            <Plus size={16} /> New status
          </button>
        </div>
      }
    >
      {loading && (
        <div className="workspace-card">
          <LoadingSkeleton rows={4} />
        </div>
      )}

      {!loading && error && (
        <div className="workspace-card">
          <ErrorState
            title="Could not load statuses"
            message={error}
            onRetry={handleRetry}
          />
        </div>
      )}

      {!loading && !error && (
        <div className="status-page-stack">
          {/* My Status Card */}
          <section className="workspace-card my-status-card" aria-label="My status">
            <button
              type="button"
              className="my-status-main"
              onClick={openOwnViewer}
            >
              <StatusRingAvatar
                name={myDisplayName}
                src={user?.profile_picture || user?.avatar || null}
                hasStatuses={myStatuses.length > 0}
                hasUnviewed={myStatuses.length > 0}
                showAddBadge={myStatuses.length === 0}
              />
              <div className="my-status-copy">
                <h2>My status</h2>
                {myStatuses.length === 0 ? (
                  <p>Tap to share a text, photo, or video update</p>
                ) : (
                  <>
                    <p>
                      {myStatuses.length} active update
                      {myStatuses.length === 1 ? "" : "s"} · Latest{" "}
                      {formatRelativeTime(
                        myStatuses[myStatuses.length - 1]?.created_at,
                      )}
                    </p>
                    <span className="my-status-stats">
                      <Eye size={13} /> {totalMyViews} total view
                      {totalMyViews === 1 ? "" : "s"}
                    </span>
                  </>
                )}
              </div>
            </button>

            <div className="my-status-actions">
              {myStatuses.length > 0 && (
                <button
                  type="button"
                  className="secondary-action"
                  onClick={openOwnViewer}
                >
                  <Eye size={15} /> View mine
                </button>
              )}
              <button
                type="button"
                className="primary-action"
                onClick={() => setComposerOpen(true)}
              >
                <Plus size={15} /> Add update
              </button>
            </div>
          </section>

          {/* Recent Updates (Unviewed Friend Statuses) */}
          {recentGroups.length > 0 && (
            <section className="status-section" aria-label="Recent status updates">
              <div className="status-section-head">
                <h3>Recent updates ({recentGroups.length})</h3>
              </div>

              <div className="status-feed-grid">
                {recentGroups.map((group, idx) => (
                  <article className="status-user-card" key={group.user.id}>
                    <button
                      type="button"
                      className="status-user-trigger"
                      onClick={() => openFriendViewer(recentGroups, idx)}
                    >
                      <StatusRingAvatar
                        name={group.user.displayName}
                        src={group.user.profile_picture}
                        hasStatuses
                        hasUnviewed
                      />
                      <div className="status-user-copy">
                        <strong>{group.user.displayName}</strong>
                        <span>
                          @{group.user.username} ·{" "}
                          {formatRelativeTime(group.latest_created_at)}
                        </span>
                      </div>
                      <span className="status-count-pill">
                        {group.unviewed_count} new
                      </span>
                    </button>

                    <button
                      type="button"
                      className="icon-btn"
                      disabled={busyMuteUserId === group.user.id}
                      onClick={() => handleToggleMuteUser(group.user, false)}
                      title={`Mute @${group.user.username}'s statuses`}
                      aria-label={`Mute ${group.user.displayName}`}
                    >
                      <VolumeX size={16} />
                    </button>
                  </article>
                ))}
              </div>
            </section>
          )}

          {/* Viewed Updates */}
          {viewedGroups.length > 0 && (
            <section className="status-section" aria-label="Viewed status updates">
              <div className="status-section-head">
                <h3>Viewed updates ({viewedGroups.length})</h3>
              </div>

              <div className="status-feed-grid">
                {viewedGroups.map((group, idx) => (
                  <article className="status-user-card" key={group.user.id}>
                    <button
                      type="button"
                      className="status-user-trigger"
                      onClick={() => openFriendViewer(viewedGroups, idx)}
                    >
                      <StatusRingAvatar
                        name={group.user.displayName}
                        src={group.user.profile_picture}
                        hasStatuses
                        hasUnviewed={false}
                      />
                      <div className="status-user-copy">
                        <strong>{group.user.displayName}</strong>
                        <span>
                          @{group.user.username} ·{" "}
                          {formatRelativeTime(group.latest_created_at)}
                        </span>
                      </div>
                      <span className="status-count-pill is-viewed">
                        {group.total_count}
                      </span>
                    </button>

                    <button
                      type="button"
                      className="icon-btn"
                      disabled={busyMuteUserId === group.user.id}
                      onClick={() => handleToggleMuteUser(group.user, false)}
                      title={`Mute @${group.user.username}'s statuses`}
                      aria-label={`Mute ${group.user.displayName}`}
                    >
                      <VolumeX size={16} />
                    </button>
                  </article>
                ))}
              </div>
            </section>
          )}

          {/* Empty State when no friends have active statuses */}
          {recentGroups.length === 0 && viewedGroups.length === 0 && (
            <div className="workspace-card">
              <EmptyState
                icon={<CircleDashed size={26} />}
                title="No friend updates right now"
                message="When your friends post text, photo, or video statuses, their 24-hour updates will appear here."
                action={
                  <button
                    type="button"
                    className="primary-action"
                    onClick={() => setComposerOpen(true)}
                  >
                    <Sparkles size={15} /> Post your first status
                  </button>
                }
              />
            </div>
          )}

          {/* Muted Updates Collapsible Section */}
          {mutedGroups.length > 0 && (
            <section className="status-section" aria-label="Muted status updates">
              <button
                type="button"
                className="status-muted-toggle"
                onClick={() => setShowMuted((prev) => !prev)}
                aria-expanded={showMuted}
              >
                <span>Muted updates ({mutedGroups.length})</span>
                {showMuted ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>

              {showMuted && (
                <div className="status-feed-grid">
                  {mutedGroups.map((group, idx) => (
                    <article
                      className="status-user-card status-muted-card"
                      key={group.user.id}
                    >
                      <button
                        type="button"
                        className="status-user-trigger"
                        onClick={() => openFriendViewer(mutedGroups, idx)}
                      >
                        <StatusRingAvatar
                          name={group.user.displayName}
                          src={group.user.profile_picture}
                          hasStatuses
                          hasUnviewed={false}
                        />
                        <div className="status-user-copy">
                          <strong>{group.user.displayName}</strong>
                          <span>@{group.user.username} · Muted</span>
                        </div>
                      </button>

                      <button
                        type="button"
                        className="secondary-action"
                        disabled={busyMuteUserId === group.user.id}
                        onClick={() => handleToggleMuteUser(group.user, true)}
                      >
                        <Volume2 size={14} /> Unmute
                      </button>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    <CreateStatusModal
      open={composerOpen}
      onClose={() => setComposerOpen(false)}
      onCreated={() => {
        void loadStatuses();
      }}
    />
    {viewerState && (
     <StatusViewerModal
       viewerState={viewerState}
       onClose={() => setViewerState(null)}
       onStatusMutated={() => {
         void loadStatuses();
       }}
     />
   )}

   <MutedStatusesModal
     open={mutedModalOpen}
     onClose={() => setMutedModalOpen(false)}
     onChanged={() => {
       void loadStatuses();
     }}
   />


    </WorkspacePage>
  );
}

