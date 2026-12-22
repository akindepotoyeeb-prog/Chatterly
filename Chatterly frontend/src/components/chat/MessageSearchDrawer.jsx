import { useEffect, useState } from "react";
import { Paperclip, Search, X } from "lucide-react";
import {
  MESSAGE_TYPE_LABELS,
  searchMessagesRest,
} from "../../services/messageService.js";

const TYPE_FILTERS = [
  { id: "", label: "All" },
  { id: "image", label: "Photos" },
  { id: "video", label: "Videos" },
  { id: "document", label: "Docs" },
  { id: "voice", label: "Voice" },
];

function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

export default function MessageSearchDrawer({
  open,
  activeConversationId,
  conversationsById,
  onClose,
  onSelectResult,
}) {
  const [query, setQuery] = useState("");
  const [scopeAll, setScopeAll] = useState(false);
  const [messageType, setMessageType] = useState("");
  const [results, setResults] = useState([]);
  const [count, setCount] = useState(0);
  const [nextPage, setNextPage] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  const hasActiveFilter = Boolean(query.trim() || messageType);

  useEffect(() => {
    if (!open || !hasActiveFilter) return undefined;

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const res = await searchMessagesRest({
          q: query.trim(),
          conversationId: scopeAll ? null : activeConversationId,
          messageType,
          page: 1,
        });
        if (cancelled) return;
        setResults(res.results);
        setCount(res.count);
        setNextPage(res.nextPage);
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || "Search failed.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, hasActiveFilter, query, scopeAll, activeConversationId, messageType]);


  if (!open) return null;

  async function handleLoadMore() {
    if (!nextPage || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await searchMessagesRest({
        q: query.trim(),
        conversationId: scopeAll ? null : activeConversationId,
        messageType,
        page: nextPage,
      });
      setResults((prev) => [...prev, ...res.results]);
      setNextPage(res.nextPage);
    } catch {
      /* ignore */
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <aside className="chat-search-drawer" aria-label="Search messages">
      <div className="drawer-head">
        <h3>Search messages</h3>
        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          aria-label="Close search"
        >
          <X size={18} />
        </button>
      </div>

      <div className="chat-search-controls">
        <label className="conversation-search" style={{ margin: 0 }}>
          <Search size={16} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search text or filenames…"
            autoFocus
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </label>

        <div className="chat-search-scopes">
          <button
            type="button"
            className={`chat-filter-chip ${!scopeAll ? "is-active" : ""}`}
            onClick={() => setScopeAll(false)}
          >
            This chat
          </button>
          <button
            type="button"
            className={`chat-filter-chip ${scopeAll ? "is-active" : ""}`}
            onClick={() => setScopeAll(true)}
          >
            All chats
          </button>
        </div>

        <div className="chat-search-types">
          {TYPE_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`chat-filter-chip ${messageType === f.id ? "is-active" : ""}`}
              onClick={() => setMessageType(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="chat-search-results">
        {loading && <p className="drawer-muted">Searching…</p>}
        {!loading && error && (
          <p className="dashboard-feedback-error" style={{ fontSize: "0.76rem" }}>
            {error}
          </p>
        )}

        {!loading && !error && !query.trim() && !messageType && (
          <p className="drawer-muted">
            Enter a keyword or select a media filter to search messages.
          </p>
        )}

        {!loading &&
          !error &&
          (query.trim() || messageType) &&
          results.length === 0 && (
            <p className="drawer-muted">No matching messages found.</p>
          )}

        {!loading && results.length > 0 && (
          <>
            <span className="chat-search-count">
              {count} match{count === 1 ? "" : "es"}
            </span>
            {results.map((msg) => {
              const conv = conversationsById.get(msg.conversation_id);
              const preview =
                msg.content ||
                MESSAGE_TYPE_LABELS[msg.message_type] ||
                "Attachment";
              return (
                <button
                  key={msg.id}
                  type="button"
                  className="chat-search-item"
                  onClick={() => onSelectResult(msg)}
                >
                  <div className="chat-search-item-head">
                    <strong>
                      {scopeAll && conv
                        ? `${conv.displayTitle} · ${msg.sender_name}`
                        : msg.sender_name}
                    </strong>
                    <time>{formatDate(msg.created_at)}</time>
                  </div>
                  <p>
                    {msg.attachments?.length > 0 && (
                      <Paperclip
                        size={12}
                        style={{ display: "inline", marginRight: 4 }}
                      />
                    )}
                    {preview}
                  </p>
                </button>
              );
            })}

            {nextPage && (
              <button
                type="button"
                className="secondary-action"
                disabled={loadingMore}
                onClick={handleLoadMore}
              >
                {loadingMore ? "Loading…" : "Load more"}
              </button>
            )}
          </>
        )}
      </div>
    </aside>
  );
}


