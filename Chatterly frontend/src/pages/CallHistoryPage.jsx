import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Video,
} from "lucide-react";
import WorkspacePage from "./WorkspacePage.jsx";
import Avatar from "../components/common/Avatar.jsx";
import LoadingSkeleton from "../components/common/LoadingSkeleton.jsx";
import ErrorState from "../components/common/ErrorState.jsx";
import EmptyState from "../components/common/EmptyState.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useCall } from "../context/CallContext.jsx";
import { getCallHistory } from "../services/callService.js";

const FILTER_TABS = [
  { id: "all", label: "All calls" },
  { id: "incoming", label: "Incoming" },
  { id: "outgoing", label: "Outgoing" },
  { id: "missed", label: "Missed" },
];

function formatDuration(sec) {
  const s = Math.max(0, Number(sec) || 0);
  if (s === 0) return "";
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return mins > 0 ? `${mins}m ${rem}s` : `${rem}s`;
}

function formatCallDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function CallHistoryPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { callPhase, startOutgoingCall } = useCall();

  const [filter, setFilter] = useState("all");
  const [items, setItems] = useState([]);
  const [nextPage, setNextPage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  const loadHistory = useCallback(async (activeFilter) => {
    setLoading(true);
    setError("");
    try {
      const res = await getCallHistory({ filter: activeFilter, page: 1 });
      setItems(res.results);
      setNextPage(res.nextPage);
    } catch (err) {
      setError(err?.message || "Unable to load call history.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    getCallHistory({ filter, page: 1 })
      .then((res) => {
        if (!cancelled) {
          setItems(res.results);
          setNextPage(res.nextPage);
          setError("");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err?.message || "Unable to load call history.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filter]);

  async function handleLoadMore() {
    if (!nextPage || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await getCallHistory({ filter, page: nextPage });
      setItems((prev) => [...prev, ...res.results]);
      setNextPage(res.nextPage);
    } catch {
      /* ignore */
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleCallBack(call) {
    if (!call?.conversation_id || callPhase !== "idle") return;
    await startOutgoingCall({
      conversationId: call.conversation_id,
      callType: call.call_type || "voice",
    });
  }

  return (
    <WorkspacePage
      title="Call history"
      subtitle="Recent voice and video calls across your direct chats and groups"
      active="/app/calls"
      actions={
        <button
          type="button"
          className="secondary-action"
          onClick={() => navigate("/app")}
        >
          Back to chats
        </button>
      }
    >
      <div className="friends-tabs" role="tablist" aria-label="Call history filter">
        {FILTER_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={filter === tab.id}
            className={`friends-tab ${filter === tab.id ? "is-active" : ""}`}
            onClick={() => {
              if (tab.id !== filter) {
                setLoading(true);
                setFilter(tab.id);
              }
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading && (
        <div className="workspace-card">
          <LoadingSkeleton rows={5} />
        </div>
      )}

      {!loading && error && (
        <div className="workspace-card">
          <ErrorState
            title="Could not load call history"
            message={error}
            onRetry={() => void loadHistory(filter)}
          />
        </div>
      )}

      {!loading && !error && items.length === 0 && (
        <div className="workspace-card">
          <EmptyState
            icon={<PhoneCall size={26} />}
            title="No calls recorded"
            message="Start a voice or video call from any direct conversation or group chat."
          />
        </div>
      )}

      {!loading && !error && items.length > 0 && (
        <div className="workspace-card new-chat-list">
          {items.map((entry) => {
            const call = entry.call;
            if (!call) return null;

            const isMissed =
              entry.my_status === "missed" || call.status === "missed";
            const isOutgoing = entry.direction === "outgoing";
            const isVideo = call.call_type === "video";

            const peer =
              call.call_scope === "direct"
                ? call.participants?.find((p) => p.user?.id !== user?.id)?.user
                : null;

            const title =
              call.conversation_title || peer?.displayName || "Call";
            const durText = formatDuration(call.duration_seconds);

            return (
              <div
                key={entry.id}
                className="new-chat-contact"
                style={{ cursor: "default" }}
              >
                <Avatar
                  name={title}
                  src={peer?.profile_picture || null}
                  size="md"
                />

                <span>
                  <strong style={isMissed ? { color: "var(--danger)" } : undefined}>
                    {title}
                  </strong>
                  <small style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {isMissed ? (
                      <PhoneMissed size={13} color="var(--danger)" />
                    ) : isOutgoing ? (
                      <PhoneOutgoing size={13} />
                    ) : (
                      <PhoneIncoming size={13} />
                    )}
                    <span>
                      {isMissed
                        ? "Missed"
                        : isOutgoing
                          ? "Outgoing"
                          : "Incoming"}{" "}
                      {isVideo ? "video" : "voice"} call
                      {durText ? ` · ${durText}` : ""}
                      {" · "}
                      {formatCallDate(entry.created_at)}
                    </span>
                  </small>
                </span>

                <button
                  type="button"
                  className="secondary-action"
                  disabled={callPhase !== "idle"}
                  onClick={() => void handleCallBack(call)}
                  title={`Start ${isVideo ? "video" : "voice"} call`}
                  aria-label={`Call ${title}`}
                >
                  {isVideo ? <Video size={15} /> : <Phone size={15} />}
                  <span>Call</span>
                </button>
              </div>
            );
          })}

          {nextPage && (
            <div style={{ padding: "12px 0", textAlign: "center" }}>
              <button
                type="button"
                className="secondary-action"
                disabled={loadingMore}
                onClick={handleLoadMore}
              >
                {loadingMore ? "Loading…" : "Load more"}
              </button>
            </div>
          )}
        </div>
      )}
    </WorkspacePage>
  );
}
