import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowUpRight,
  Bell,
  CheckCheck,
  CircleDashed,
  Inbox,
  MessageCircle,
  UserPlus,
  PhoneMissed,
  ShieldAlert,
} from "lucide-react";

import WorkspacePage from "./WorkspacePage.jsx";
import LoadingSkeleton from "../components/common/LoadingSkeleton.jsx";
import ErrorState from "../components/common/ErrorState.jsx";
import EmptyState from "../components/common/EmptyState.jsx";
import { useChatUI } from "../context/ChatContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import {
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "../services/notificationService.js";

function formatRelativeTime(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";

  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

function getNotificationIcon(notif) {
  const type = String(notif.type || "").toLowerCase();
  if (type.includes("status")) return <CircleDashed size={18} />;
  if (type.includes("friend")) return <UserPlus size={18} />;
  if (type.includes("security")) return <ShieldAlert size={18} />;
  if (type.includes("call")) return <PhoneMissed size={18} />;
  if (type.includes("message") || notif.data?.conversation_id) {
    return <MessageCircle size={18} />;
  }
  return <Bell size={18} />;
}


export default function NotificationsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { openChat, latestNotification, setUnreadNotificationsCount } =
    useChatUI();

  const [items, setItems] = useState([]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyAll, setBusyAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getNotifications({ unreadOnly: false })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        setUnreadNotificationsCount(res.unreadCount);
        setError("");
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err?.message || "Unable to load notifications.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [setUnreadNotificationsCount]);

  function handleRetryNotifications() {
    setLoading(true);
    setError("");
    getNotifications({ unreadOnly: false })
      .then((res) => {
        setItems(res.items);
        setUnreadNotificationsCount(res.unreadCount);
      })
      .catch((err) => {
        setError(err?.message || "Unable to load notifications.");
      })
      .finally(() => {
        setLoading(false);
      });
  }

  const mergedItems = useMemo(() => {
    if (!latestNotification?.id) return items;
    if (items.some((item) => item.id === latestNotification.id)) return items;
    return [latestNotification, ...items];
  }, [items, latestNotification]);

  const unreadCount = useMemo(
    () => mergedItems.filter((n) => !n.is_read).length,
    [mergedItems],
  );

  const visibleItems = useMemo(
    () =>
      unreadOnly ? mergedItems.filter((n) => !n.is_read) : mergedItems,
    [mergedItems, unreadOnly],
  );

  async function handleMarkRead(notif, silent = false) {
    if (notif.is_read) return;
    setItems((prev) => {
      const base = prev.some((x) => x.id === notif.id)
        ? prev
        : [notif, ...prev];
      return base.map((item) =>
        item.id === notif.id ? { ...item, is_read: true } : item,
      );
    });
    setUnreadNotificationsCount((c) => Math.max(0, c - 1));

    try {
      await markNotificationRead(notif.id);
    } catch (err) {
      if (!silent) {
        toast.showToast(
          err?.message || "Could not mark notification as read.",
          "error",
        );
      }
    }
  }

  async function handleMarkAllRead() {
    if (busyAll || unreadCount === 0) return;
    setBusyAll(true);
    try {
      await markAllNotificationsRead();
      setItems((prev) =>
        mergedItems.map((item) => ({
          ...(prev.find((p) => p.id === item.id) || item),
          is_read: true,
        })),
      );
      setUnreadNotificationsCount(0);
      toast.showToast("All notifications marked as read.", "success");
    } catch (err) {
      toast.showToast(
        err?.message || "Could not mark all notifications as read.",
        "error",
      );
    } finally {
      setBusyAll(false);
    }
  }

  async function handleOpenNotification(notif) {
    if (!notif.is_read) {
      await handleMarkRead(notif, true);
    }

    const convId = notif.data?.conversation_id;
    const type = String(notif.type || "").toLowerCase();

    if (convId) {
      openChat(convId);
      navigate("/app");
      return;
    }

    if (type.includes("status") || notif.data?.status_id) {
      navigate("/app/status");
      return;
    }

    if (type.includes("friend")) {
      navigate("/app/contacts");
    }
    if (type.includes("call") || notif.data?.call_id) {
      navigate("/app/calls");
    }
    if (type.includes("security") || notif.data?.call_id) {
      navigate("/app/security");
    }
  }


  return (
    <WorkspacePage
      title="Notifications"
      subtitle="Real-time alerts for messages, friend requests, and group updates"
      active="/app/notifications"
      actions={
        <button
          type="button"
          className="secondary-action"
          disabled={busyAll || unreadCount === 0}
          onClick={handleMarkAllRead}
        >
          <CheckCheck size={16} />
          {busyAll ? "Updating…" : "Mark all read"}
        </button>
      }
    >
      <div className="workspace-card notification-summary">
        <Bell size={20} />
        <strong>
          {unreadCount} unread update{unreadCount === 1 ? "" : "s"}
        </strong>
      </div>

      <div className="segmented-filter" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={!unreadOnly}
          className={!unreadOnly ? "selected" : ""}
          onClick={() => setUnreadOnly(false)}
        >
          All activity ({mergedItems.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={unreadOnly}
          className={unreadOnly ? "selected" : ""}
          onClick={() => setUnreadOnly(true)}
        >
          Unread ({unreadCount})
        </button>
      </div>

      {loading && (
        <div className="workspace-card">
          <LoadingSkeleton rows={4} />
        </div>
      )}

      {!loading && error && (
        <div className="workspace-card">
          <ErrorState
            title="Could not load notifications"
            message={error}
            onRetry={handleRetryNotifications}
          />
        </div>
      )}

      {!loading && !error && visibleItems.length === 0 && (
        <div className="workspace-card">
          <EmptyState
            icon={<Inbox size={26} />}
            title="You're all caught up"
            message={
              unreadOnly
                ? "No unread notifications right now."
                : "Notifications for new messages and friend requests will appear here."
            }
          />
        </div>
      )}

      {!loading && !error && visibleItems.length > 0 && (
        <div className="notification-list">
          {visibleItems.map((n) => {
            const isNavigable =
              Boolean(n.data?.conversation_id) ||
              Boolean(n.data?.status_id) ||
              String(n.type || "").toLowerCase().includes("friend") ||
              String(n.type || "").toLowerCase().includes("status");

            return (
              <article
                key={n.id}
                className={`workspace-card notification-item ${n.is_read ? "is-read" : "is-unread"}`}
                style={isNavigable ? { cursor: "pointer" } : undefined}
                onClick={() => isNavigable && handleOpenNotification(n)}
              >
                <div className="notification-icon">
                  {getNotificationIcon(n)}
                </div>

                <div className="notification-copy">
                  <div className="notification-title-line">
                    <h2>{n.title}</h2>
                    <span>{formatRelativeTime(n.created_at)}</span>
                  </div>
                  {n.body && <p>{n.body}</p>}
                </div>

                <div
                  style={{ display: "flex", alignItems: "center", gap: "8px" }}
                  onClick={(e) => e.stopPropagation()}
                >
                  {isNavigable && (
                    <button
                      type="button"
                      className="text-action"
                      onClick={() => handleOpenNotification(n)}
                    >
                      Open{" "}
                      <ArrowUpRight
                        size={12}
                        style={{ verticalAlign: "middle" }}
                      />
                    </button>
                  )}
                  {!n.is_read && (
                    <button
                      type="button"
                      className="text-action"
                      onClick={() => handleMarkRead(n)}
                    >
                      Mark read
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </WorkspacePage>
  );
}