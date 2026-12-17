import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronDown,
  CircleHelp,
  Clock,
  Info,
  LogOut,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  PencilLine,
  Reply,
  Search,
  Send,
  Settings,
  CircleDashed,
  Smile,
  Trash2,
  Users,
  X,
} from "lucide-react";
import Avatar from "../components/common/Avatar.jsx";
import Logo from "../components/common/Logo.jsx";
import ThemeToggle from "../components/common/ThemeToggle.jsx";
import GroupInfoDrawer from "../components/chat/GroupInfoDrawer.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useChatUI } from "../context/ChatContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { getMessages } from "../services/messageService.js";
import "../styles/dashboard.css";

const EDIT_WINDOW_MS = 15 * 60 * 1000;
const DELETE_EVERYONE_WINDOW_MS = 48 * 60 * 60 * 1000;


function formatTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatLastSeen(value) {
  if (!value) return "Offline";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Offline";
  return `Last seen ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function initials(name = "") {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function MessageStatusIcon({ status }) {
  if (status === "sending") return <Clock size={12} />;
  if (status === "read") {
    return <CheckCheck size={14} style={{ color: "var(--accent-strong)" }} />;
  }
  if (status === "delivered") return <CheckCheck size={14} />;
  return <Check size={14} />;
}

export default function Dashboard() {
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const { showToast } = useToast();
  const {
    activeChatId,
    mobileView,
    openChat,
    closeChat,
    conversations,
    conversationsLoading,
    conversationsError,
    refreshConversations,
    messages,
    setMessages,
    typingByConversation,
    onlineUsers,
    presenceStatus,
    chatSocketStatus,
    unreadNotificationsCount,
    hasUnviewedStatuses,
    sendChatMessage,
    editChatMessage,
    removeMessageForMe,
    removeMessageForEveryone,
    sendTyping,
    acknowledgeConversationRead,
    setConversationMuted,
  } = useChatUI();

  

  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [editingMsgId, setEditingMsgId] = useState(null);
  const [editDraft, setEditDraft] = useState("");
  const [openMenuMsgId, setOpenMenuMsgId] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesError, setMessagesError] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [nextPage, setNextPage] = useState(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const scrollAreaRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const composerRef = useRef(null);
  const initialScrollDoneRef = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  const selectedChat = useMemo(
    () =>
      conversations.find((chat) => chat.id === activeChatId) ??
      conversations[0] ??
      null,
    [conversations, activeChatId],
  );

  const activeConversationId = selectedChat?.id ?? null;

  useEffect(() => {
    if (!activeConversationId) return undefined;
    let cancelled = false;

    getMessages(activeConversationId, { page: 1, pageSize: 30 })
      .then((res) => {
        if (cancelled) return;
        setMessages(res.messages);
        setHasMore(res.hasMore);
        setNextPage(res.nextPage);
        setMessagesError("");
        void acknowledgeConversationRead(activeConversationId);
      })
      .catch((err) => {
        if (!cancelled) {
          setMessagesError(err?.message || "Unable to load messages.");
        }
      })
      .finally(() => {
        if (!cancelled) setMessagesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeConversationId, setMessages, acknowledgeConversationRead]);

  useEffect(() => {
    if (!scrollAreaRef.current || loadingOlder) return;
    const el = scrollAreaRef.current;
    const distanceFromBottom =
      el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 220) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, loadingOlder]);

  const myDisplayName =
    `${user?.first_name || ""} ${user?.last_name || ""}`.trim() ||
    user?.username ||
    "Chatterly User";

  const selectedOther = selectedChat?.otherParticipant || null;
  const selectedIsOnline = selectedOther
    ? Boolean(
        onlineUsers[selectedOther.id]?.is_online ?? selectedOther.is_online,
      )
    : false;
  const selectedLastSeen = selectedOther
    ? (onlineUsers[selectedOther.id]?.last_seen_at ??
      selectedOther.last_seen_at ??
      null)
    : null;

  const activeTypingNames = useMemo(() => {
    if (!activeConversationId) return [];
    const typers = Object.values(
      typingByConversation[activeConversationId] || {},
    );
    return typers.map((t) =>
      typeof t === "string"
        ? t
        : t.display_name || t.name || t.username || "Someone",
    );
  }, [activeConversationId, typingByConversation]);

  useEffect(() => {
    const updateViewportHeight = () => {
      const vv = window.visualViewport;
      const height = vv ? vv.height : window.innerHeight;
      document.documentElement.style.setProperty(
        "--app-viewport-height",
        `${Math.round(height)}px`,
      );
    };

    updateViewportHeight();
    window.visualViewport?.addEventListener("resize", updateViewportHeight);
    window.visualViewport?.addEventListener("scroll", updateViewportHeight);
    window.addEventListener("resize", updateViewportHeight);

    return () => {
      window.visualViewport?.removeEventListener("resize", updateViewportHeight);
      window.visualViewport?.removeEventListener("scroll", updateViewportHeight);
      window.removeEventListener("resize", updateViewportHeight);
      document.documentElement.style.removeProperty ("--app-viewport-height");
    };
  }, []);

  useEffect(() => {
    if (!activeConversationId) return undefined;
    let cancelled = false;
    initialScrollDoneRef.current = false;

    getMessages(activeConversationId, { page: 1, pageSize: 30 })
      .then((res) => {
        if (cancelled) return;
        setMessages(res.messages);
        setHasMore(res.hasMore);
        setNextPage(res.nextPage);
        setMessagesError("");
        void acknowledgeConversationRead(activeConversationId);
      })
      .catch((err) => {
        if (!cancelled) {
          setMessagesError(err?.message || "Unable to load messages.");
        }
      })
      .finally(() => {
        if (!cancelled) setMessagesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeConversationId, setMessages, acknowledgeConversationRead]);

useEffect(() => {
  if (!scrollAreaRef.current || loadingOlder || messages.length === 0) return;
  const el = scrollAreaRef.current;

  if (!initialScrollDoneRef.current) {
    el.scrollTop = el.scrollHeight;
    initialScrollDoneRef.current = true;
    return;
  }

  const distanceFromBottom =
    el.scrollHeight - el.scrollTop - el.clientHeight;
  if (distanceFromBottom < 220) {
    el.scrollTop = el.scrollHeight;
  }
}, [messages.length, activeConversationId, loadingOlder]);


  const filteredChats = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return conversations;
    return conversations.filter((chat) =>
      `${chat.displayTitle} ${chat.lastMessagePreview ?? ""}`
        .toLowerCase()
        .includes(term),
    );
  }, [conversations, query]);

  async function handleLoadOlder() {
    if (!activeConversationId || !hasMore || !nextPage || loadingOlder) return;
    setLoadingOlder(true);
    const el = scrollAreaRef.current;
    const prevHeight = el ? el.scrollHeight : 0;

    try {
      const res = await getMessages(activeConversationId, {
        page: nextPage,
        pageSize: 30,
      });
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const olderUnique = res.messages.filter((m) => !existingIds.has(m.id));
        return [...olderUnique, ...prev];
      });
      setHasMore(res.hasMore);
      setNextPage(res.nextPage);
      window.requestAnimationFrame(() => {
        if (el) {
          el.scrollTop = el.scrollHeight - prevHeight;
        }
      });
    } catch (err) {
      showToast(err?.message || "Could not load older messages.", "error");
    } finally {
      setLoadingOlder(false);
    }
  }

  function canEditMessage(message) {
    if (!message || message.is_deleted || message.optimistic) return false;
    if (message.sender_id !== user?.id) return false;
    const createdAt = new Date(message.created_at).getTime();
    if (Number.isNaN(createdAt)) return false;
    return now - createdAt <= EDIT_WINDOW_MS;
  }

  function canDeleteForEveryone(message) {
    if (!message || message.is_deleted || message.optimistic) return false;
    const isAdminOrOwner =
      selectedChat?.type === "group" &&
      (selectedChat?.my_role === "owner" || selectedChat?.my_role === "admin");
    if (isAdminOrOwner) return true;
    if (message.sender_id !== user?.id) return false;
    const createdAt = new Date(message.created_at).getTime();
    if (Number.isNaN(createdAt)) return false;
    return now - createdAt <= DELETE_EVERYONE_WINDOW_MS;
  }

  function startEdit(message) {
    setOpenMenuMsgId(null);
    setEditingMsgId(message.id);
    setEditDraft(message.content || "");
  }

  function cancelEdit() {
    setEditingMsgId(null);
    setEditDraft("");
  }

  async function saveEdit(message) {
    const trimmed = editDraft.trim();
    if (!trimmed || !selectedChat) return;
    if (trimmed === message.content) {
      cancelEdit();
      return;
    }
    try {
      await editChatMessage(selectedChat.id, message.id, trimmed);
      cancelEdit();
    } catch (err) {
      showToast(err?.message || "Could not edit message.", "error");
    }
  }

  async function handleDeleteForMe(message) {
    setOpenMenuMsgId(null);
    try {
      await removeMessageForMe(message.id);
      showToast("Message removed for you.", "success");
    } catch (err) {
      showToast(err?.message || "Could not delete message.", "error");
    }
  }

  async function handleDeleteForEveryone(message) {
    setOpenMenuMsgId(null);
    if (!selectedChat) return;
    try {
      await removeMessageForEveryone(selectedChat.id, message.id);
      showToast("Message deleted for everyone.", "success");
    } catch (err) {
      showToast(
        err?.message || "Could not delete message for everyone.",
        "error",
      );
    }
  }

  function resizeComposer(el) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
}

  function handleDraftChange(value, targetEl = null) {
    setDraft(value);
    if (targetEl) resizeComposer(targetEl);
    if (!selectedChat) return;

    if (value.trim()) {
      sendTyping(selectedChat.id, true);
      if (typingTimeoutRef.current) {
        window.clearTimeout(typingTimeoutRef.current);
      }
      typingTimeoutRef.current = window.setTimeout(() => {
        sendTyping(selectedChat.id, false);
      }, 2500);
    } else {
      sendTyping(selectedChat.id, false);
    }
  }


  async function handleSend(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !selectedChat || sending) return;

    if (typingTimeoutRef.current) {
      window.clearTimeout(typingTimeoutRef.current);
    }
    sendTyping(selectedChat.id, false);

    setSending(true);
    const currentReply = replyTo;
    setDraft("");
    setReplyTo(null);

    if (composerRef.current) {
      composerRef.current.style.height = "auto";
    }


    try {
      await sendChatMessage(selectedChat.id, {
        content: text,
        replyTo: currentReply,
      });
    } catch (err) {
      setDraft(text);
      setReplyTo(currentReply);
      showToast(err?.message || "Message could not be sent.", "error");
    } finally {
      setSending(false);
    }
  }

  async function handleToggleMute(nextMuted) {
    if (!selectedChat) return;
    try {
      await setConversationMuted(selectedChat.id, nextMuted);
      showToast(
        nextMuted ? "Conversation muted." : "Conversation unmuted.",
        "success",
      );
    } catch (err) {
      showToast(err?.message || "Could not update mute setting.", "error");
    }
  }

  async function handleSignOut() {
    try {
      await signOut();
      showToast("You have signed out.", "success");
      navigate("/sign-in", { replace: true });
    } catch (err) {
      showToast(err?.message || "Unable to sign out.", "error");
    }
  }
  
  return (
    
    <main
      className="dashboard-shell"
      onClick={() => openMenuMsgId && setOpenMenuMsgId(null)}
    >
      <aside className="dashboard-rail">
        <button
          className="rail-button rail-button-notif"
          onClick={() => navigate("/app/status")}
          aria-label="Status & Stories"
          title="Status & Stories"
        >
          <CircleDashed size={20} />
          {hasUnviewedStatuses && (
            <span className="rail-status-dot" aria-hidden="true" />
          )}
        </button>
        <div className="dashboard-rail-logo">
          <Logo showName={false} />
        </div>
        <button
          className="rail-button rail-button-active"
          aria-label="Chats"
          title="Chats"
        >
          <MessageCircle size={20} />
        </button>
        <button
          className="rail-button"
          onClick={() => navigate("/app/contacts")}
          aria-label="Friends & Contacts"
          title="Friends & Contacts"
        >
          <Users size={20} />
        </button>

        <button
          className="rail-button rail-button-notif"
          onClick={() => navigate("/app/notifications")}
          aria-label="Notifications"
          title="Notifications"
        >
          <Bell size={20} />
          {unreadNotificationsCount > 0 && (
            <span className="rail-notif-dot" aria-hidden="true" />
          )}
        </button>
        <div className="dashboard-rail-spacer" ></div>
        <button
          className="rail-button"
          onClick={() => navigate("/app/help")}
          aria-label="Help"
          title="Help"
        >
          <CircleHelp size={20} />
        </button>
        <button
          className="rail-button"
          onClick={() => navigate("/app/settings")}
          aria-label="Settings"
          title="Settings"
        >
          <Settings size={20} />
        </button>
        <button
          className="dashboard-rail-avatar"
          onClick={() => navigate("/app/profile")}
          title="My profile"
          aria-label="My profile"
        >
          {initials(myDisplayName)}
        </button>
      </aside>

      <section
        className={`conversation-pane ${mobileView === "chat" ? "conversation-pane-hidden" : ""}`}
      >
        <header className="conversation-topbar">
          <div>
            <span className="dashboard-eyebrow">CHATTERLY</span>
            <h1>Messages</h1>
          </div>
          <button
            className="dashboard-icon-button"
            onClick={() => navigate("/app/new-chat")}
            aria-label="New conversation"
            title="New direct or group chat"
          >
            <PencilLine size={18} />
          </button>
        </header>

        <label className="conversation-search">
          <Search size={17} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search conversations"
            aria-label="Search conversations"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
            >
              <X size={15} />
            </button>
          )}
        </label>

        <div className="conversation-section-label">
          <span>CONVERSATIONS ({filteredChats.length})</span>
          <button
            type="button"
            onClick={() => navigate("/app/contacts")}
            title="Find friends"
          >
            <Users size={13} /> Friends
          </button>
        </div>

        <div className="conversation-list">
          {conversationsLoading && conversations.length === 0 && (
            <div className="dashboard-feedback">Loading conversations…</div>
          )}

          {conversationsError && (
            <div className="dashboard-feedback dashboard-feedback-error">
              <p>{conversationsError}</p>
              <button type="button" onClick={refreshConversations}>
                Try again
              </button>
            </div>
          )}

          {!conversationsLoading &&
            !conversationsError &&
            filteredChats.length === 0 && (
              <div className="dashboard-feedback">
                <p>No conversations yet.</p>
                <button
                  type="button"
                  onClick={() => navigate("/app/new-chat")}
                >
                  Start a chat
                </button>
              </div>
            )}

          {filteredChats.map((chat) => {
            const otherId = chat.otherParticipant?.id;
            const isOnline =
              chat.type === "direct" && otherId
                ? Boolean(
                    onlineUsers[otherId]?.is_online ??
                      chat.otherParticipant?.is_online,
                  )
                : undefined;

            const chatTypers = Object.values(
              typingByConversation[chat.id] || {},
            );

            return (
              <button
                key={chat.id}
                type="button"
                className={`conversation-item ${selectedChat?.id === chat.id ? "conversation-item-active" : ""}`}
                onClick={() => openChat(chat.id)}
              >
                <Avatar
                  name={chat.displayTitle}
                  src={chat.displayAvatar}
                  size="lg"
                  online={isOnline}
                />
                <span className="conversation-copy">
                  <span className="conversation-name-row">
                    <strong>
                      {chat.displayTitle}
                      {chat.is_muted && (
                        <BellOff
                          size={12}
                          style={{
                            display: "inline",
                            marginLeft: 5,
                            opacity: 0.65,
                          }}
                        />
                      )}
                    </strong>
                    <time>{formatTime(chat.updated_at)}</time>
                  </span>
                  <span className="conversation-preview-row">
                    <span
                      className={
                        chatTypers.length > 0 ? "typing-preview-text" : ""
                      }
                    >
                      {chatTypers.length > 0
                        ? "typing…"
                        : chat.lastMessagePreview || "No messages yet"}
                    </span>
                    {chat.unread_count > 0 && (
                      <b className="unread-count">{chat.unread_count}</b>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="conversation-pane-footer">
          <span
            className="online-indicator"
            style={{
              background:
                presenceStatus === "open" ? "#22c55e" : "var(--warning)",
            }}
          />
          {presenceStatus === "open" ? "Real-time connected" : "Connecting…"}
        </div>
      </section>

      <section
        className={`chat-pane ${mobileView === "list" ? "chat-pane-mobile-hidden" : ""}`}
      >
        {selectedChat ? (
          <>
            <header className="chat-topbar">
              <button
                type="button"
                className="mobile-back-button"
                onClick={closeChat}
                aria-label="Back to conversations"
              >
                <ChevronDown size={20} />
              </button>

              <Avatar
                name={selectedChat.displayTitle}
                src={selectedChat.displayAvatar}
                size="md"
                online={
                  selectedChat.type === "direct" ? selectedIsOnline : undefined
                }
              />

              <div
                className="chat-person"
                style={{ cursor: "pointer" }}
                onClick={() => setDrawerOpen((prev) => !prev)}
              >
                <strong>{selectedChat.displayTitle}</strong>
                <span>
                  {activeTypingNames.length > 0 ? (
                    <em className="chat-typing-label">
                      {activeTypingNames.join(", ")} typing…
                    </em>
                  ) : selectedChat.type === "group" ? (
                    `${selectedChat.participants?.length || 0} members`
                  ) : selectedIsOnline ? (
                    <>
                      <i /> Online
                    </>
                  ) : (
                    formatLastSeen(selectedLastSeen)
                  )}
                </span>
              </div>

              <div className="chat-topbar-actions">
                <button
                  type="button"
                  className="dashboard-icon-button"
                  onClick={() => handleToggleMute(!selectedChat.is_muted)}
                  aria-label={selectedChat.is_muted ? "Unmute" : "Mute"}
                  title={
                    selectedChat.is_muted
                      ? "Unmute conversation"
                      : "Mute conversation"
                  }
                >
                  {selectedChat.is_muted ? (
                    <BellOff size={18} />
                  ) : (
                    <Bell size={18} />
                  )}
                </button>
                <button
                  type="button"
                  className={`dashboard-icon-button ${drawerOpen ? "is-active" : ""}`}
                  onClick={() => setDrawerOpen((prev) => !prev)}
                  aria-label="Conversation info"
                  title="Conversation & group details"
                >
                  <Info size={18} />
                </button>
              </div>
            </header>

            <div className="message-scroll-area" ref={scrollAreaRef}>
              {hasMore && (
                <div className="load-older-wrap">
                  <button
                    type="button"
                    className="secondary-action"
                    disabled={loadingOlder}
                    onClick={handleLoadOlder}
                  >
                    {loadingOlder ? "Loading older…" : "Load older messages"}
                  </button>
                </div>
              )}

              {messagesLoading && (
                <div className="dashboard-feedback">Loading messages…</div>
              )}

              {messagesError && (
                <div className="dashboard-feedback dashboard-feedback-error">
                  <p>{messagesError}</p>
                  <button
                    type="button"
                    onClick={() => openChat(selectedChat.id)}
                  >
                    Try again
                  </button>
                </div>
              )}

              {!messagesLoading && !messagesError && messages.length === 0 && (
                <div className="chat-empty-state">
                  <div>
                    <MessageCircle size={26} />
                  </div>
                  <strong>Say hello to {selectedChat.displayTitle}</strong>
                  <p>Send a message below to start the conversation.</p>
                </div>
              )}

              {messages.map((message) => {
                const own = message.sender_id === user?.id;
                const isEditing = editingMsgId === message.id;
                const menuOpen = openMenuMsgId === message.id;

                return (
                  <div
                    key={message.id || message.client_msg_id}
                    className={`message-row ${own ? "message-row-own" : ""}`}
                  >
                    {!own && (
                      <Avatar
                        name={message.sender_name || selectedChat.displayTitle}
                        src={message.sender_avatar}
                        size="sm"
                      />
                    )}

                    <div className="message-content">
                      {!own && selectedChat.type === "group" && (
                        <span className="message-sender-label">
                          {message.sender_name}
                        </span>
                      )}

                      {isEditing ? (
                        <div className="message-edit-box">
                          <input
                            type="text"
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void saveEdit(message);
                              } else if (e.key === "Escape") {
                                cancelEdit();
                              }
                            }}
                            autoFocus
                          />
                          <div className="message-edit-actions">
                            <button
                              type="button"
                              className="secondary-action"
                              onClick={cancelEdit}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className="primary-action"
                              onClick={() => saveEdit(message)}
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="message-bubble-wrap">
                          <div
                            className={`message-bubble ${own ? "message-bubble-own" : ""} ${message.is_deleted ? "message-bubble-deleted" : ""}`}
                          >
                            {message.status_reply && !message.is_deleted && (
                              <div className="message-reply-quote">
                                <strong>
                                  Replied to{" "}
                                  {message.status_reply.owner_username
                                    ? `@${message.status_reply.owner_username}'s`
                                    : ""}{" "}
                                  {message.status_reply.status_type} status
                                </strong>
                                {message.status_reply.text_preview && (
                                  <span>{message.status_reply.text_preview}</span>
                                )}
                              </div>
                            )}

                            {message.reply_to && !message.is_deleted && (
                              <div className="message-reply-quote">
                                <strong>{message.reply_to.sender_name}</strong>
                                <span>{message.reply_to.content}</span>
                              </div>
                            )}

                            {message.is_deleted ? (
                              <span>This message was deleted</span>
                            ) : (
                              message.content
                            )}
                          </div>


                          {!message.optimistic && (
                            <div
                              className="message-actions-trigger"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                className="msg-menu-btn"
                                onClick={() =>
                                  setOpenMenuMsgId(
                                    menuOpen ? null : message.id,
                                  )
                                }
                                aria-label="Message actions"
                              >
                                <MoreHorizontal size={15} />
                              </button>

                              {menuOpen && (
                                <div className="msg-context-menu" role="menu">
                                  {!message.is_deleted && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReplyTo(message);
                                        setOpenMenuMsgId(null);
                                      }}
                                    >
                                      <Reply size={13} /> Reply
                                    </button>
                                  )}

                                  {canEditMessage(message) && (
                                    <button
                                      type="button"
                                      onClick={() => startEdit(message)}
                                    >
                                      <Pencil size={13} /> Edit
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => handleDeleteForMe(message)}
                                  >
                                    <Trash2 size={13} /> Delete for me
                                  </button>

                                  {canDeleteForEveryone(message) && (
                                    <button
                                      type="button"
                                      className="msg-menu-danger"
                                      onClick={() =>
                                        handleDeleteForEveryone(message)
                                      }
                                    >
                                      <Trash2 size={13} /> Delete for everyone
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      <div className="message-meta">
                        {message.is_edited && !message.is_deleted && (
                          <span>edited ·</span>
                        )}
                        <time>{formatTime(message.created_at)}</time>
                        {own && !message.is_deleted && (
                          <MessageStatusIcon status={message.status} />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

             <div className="composer-dock">
               {replyTo && (
                 <div className="composer-reply-bar">
                   <div>
                     <strong>Replying to {replyTo.sender_name}</strong>
                     <span>{replyTo.content}</span>
                   </div>
                   <button
                     type="button"
                     onClick={() => setReplyTo(null)}
                     aria-label="Cancel reply"
                   >
                     <X size={16} />
                   </button>
                 </div>
               )}

               <form className="message-composer" onSubmit={handleSend}>
                 <textarea
                   ref={composerRef}
                   rows={1}
                   value={draft}
                   onChange={(event) =>
                     handleDraftChange(event.target.value, event.target)
                   }
                   onKeyDown={(event) => {
                     if (event.key === "Enter" && !event.shiftKey) {
                       event.preventDefault();
                       void handleSend(event);
                     }
                   }}
                   placeholder={`Message ${selectedChat.displayTitle}…`}
                   aria-label="Write a message"
                 />
                 <button
                   type="button"
                   className="composer-tool"
                   onClick={() => {
                     const next = `${draft}${draft ? " " : ""}😊`;
                     handleDraftChange(next, composerRef.current);
                     composerRef.current?.focus();
                   }}
                   aria-label="Add emoji"
                 >
                   <Smile size={19} />
                 </button>
                 <button
                   className="composer-send"
                   type="submit"
                   disabled={!draft.trim() || sending}
                   aria-label="Send message"
                 >
                   {sending ? (
                     <span className="send-spinner" />
                   ) : (
                     <Send size={18} />
                   )}
                 </button>
               </form>

               <div className="composer-footnote">
                 {chatSocketStatus === "open"
                   ? "Live WebSocket active · Enter to send, Shift+Enter for new line"
                   : "Reconnecting real-time channel…"}
               </div>
            </div>

          </>
        ) : (
          <div className="chat-welcome">
            <div className="chat-welcome-icon">
              <MessageCircle size={34} />
            </div>
            <h2>Your conversations, all together.</h2>
            <p>Select a conversation or start a new chat with a friend.</p>
          </div>
        )}
      </section>

      {selectedChat && drawerOpen ? (
        <GroupInfoDrawer
          key={selectedChat.id}
          conversation={selectedChat}
          currentUserId={user?.id}
          onlineUsers={onlineUsers}
          onClose={() => setDrawerOpen(false)}
          onUpdated={refreshConversations}
          onLeftGroup={() => {
            setDrawerOpen(false);
            openChat(null);
            closeChat();
            void refreshConversations();
          }}
          onToggleMute={handleToggleMute}
        />
      ) : (
        <aside className="dashboard-right-panel">
          <div className="right-panel-top">
            <span className="right-panel-dot" /> CHATTERLY{" "}
            <button
              type="button"
              onClick={() => navigate("/app/settings")}
              aria-label="Workspace settings"
            >
              <MoreHorizontal size={19} />
            </button>
          </div>

          <div className="profile-summary">
            <Avatar
              name={myDisplayName}
              src={user?.profile_picture || user?.avatar}
              size="xl"
              online
            />
            <h2>{myDisplayName}</h2>
            <p>@{user?.username}</p>
            <span className="profile-status">
              <i /> Available
            </span>
          </div>

          <div className="profile-divider" />

          <div
            className="workspace-card"
            style={{ cursor: "pointer" }}
            onClick={() => navigate("/app/profile")}
          >
            <div className="workspace-card-icon">
              <MessageCircle size={19} />
            </div>
            <div>
              <strong>Quick actions</strong>
              <p>Manage your profile, privacy, and friends.</p>
            </div>
          </div>

          <div className="right-panel-bottom">
            <ThemeToggle />
            <button
              type="button"
              className="dashboard-signout"
              onClick={handleSignOut}
            >
              <LogOut size={16} /> Sign out
            </button>
          </div>
        </aside>
      )}
    </main>
  );
}
