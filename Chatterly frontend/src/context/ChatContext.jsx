import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useAuth } from "./AuthContext.jsx";
import { useToast } from "./ToastContext.jsx";
import {
  getConversations,
  toggleConversationMute,
} from "../services/chatService.js";
import {
  deleteMessageForEveryone,
  deleteMessageForMe,
  editMessageRest,
  markConversationDelivered,
  markConversationRead,
  normalizeMessage,
  sendMessageRest,
  upsertMessage,
} from "../services/messageService.js";
import {
  getNotifications,
  normalizeNotification,
} from "../services/notificationService.js";
import { createManagedSocket } from "../services/socket.js";
import { getStatusFeed } from "../services/statusService.js";

getNotifications
const ChatContext = createContext(null);

function generateClientMsgId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function ChatProvider({ children }) {
  const { user, isAuthenticated } = useAuth();
  const { showToast } = useToast();

  const [activeChatId, setActiveChatId] = useState(null);
  const [mobileView, setMobileView] = useState("list");

  const [conversations, setConversations] = useState([]);
  const [conversationsLoading, setConversationsLoading] = useState(false);
  const [conversationsError, setConversationsError] = useState(null);

  const [messages, setMessages] = useState([]);
  const [typingByConversation, setTypingByConversation] = useState({});

  const [onlineUsers, setOnlineUsers] = useState({});
  const [presenceStatus, setPresenceStatus] = useState("closed");
  const [chatSocketStatus, setChatSocketStatus] = useState("closed");
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [latestNotification, setLatestNotification] = useState(null);

  const [hasUnviewedStatuses, setHasUnviewedStatuses] = useState(false);
  const [statusFeedVersion, setStatusFeedVersion] = useState(0);

  const bumpStatusFeedVersion = useCallback(() => {
    setStatusFeedVersion((v) => v + 1);
  }, []);


  const activeChatIdRef = useRef(activeChatId);
  const chatSocketRef = useRef(null);
  const userRef = useRef(user);
  const seenNotificationIdsRef = useRef(new Set());

  void getNotifications
  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const refreshConversations = useCallback(async () => {
    if (!isAuthenticated) return [];
    setConversationsLoading(true);
    setConversationsError(null);
    try {
      const list = await getConversations(userRef.current?.id);
      setConversations(list);

      // Seed initial online state from direct conversation participants
      setOnlineUsers((prev) => {
        const next = { ...prev };
        for (const conv of list) {
          for (const p of conv.participants || []) {
            if (p?.id && typeof p.is_online === "boolean") {
              next[p.id] = {
                is_online: p.is_online,
                last_seen_at: p.last_seen_at ?? prev[p.id]?.last_seen_at ?? null,
              };
            }
          }
        }
        return next;
      });

      return list;
    } catch (err) {
      setConversationsError(
        err?.message || "Unable to load conversations.",
      );
      return [];
    } finally {
      setConversationsLoading(false);
    }
  }, [isAuthenticated]);

  // Load conversations & unread notifications on sign-in
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    let cancelled = false;

    void getConversations(userRef.current?.id)
      .then((list) => {
        if (cancelled) return;
        setConversations(list);
        setConversationsError(null);
        setOnlineUsers((prev) => {
          const next = { ...prev };
          for (const conv of list) {
            for (const p of conv.participants || []) {
              if (p?.id && typeof p.is_online === "boolean") {
                next[p.id] = {
                  is_online: p.is_online,
                  last_seen_at:
                    p.last_seen_at ?? prev[p.id]?.last_seen_at ?? null,
                };
              }
            }
          }
          return next;
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setConversationsError(
            err?.message || "Unable to load conversations.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setConversationsLoading(false);
      });

    void getNotifications({ unreadOnly: true })
      .then((res) => {
        if (!cancelled) setUnreadNotificationsCount(res.unreadCount);
      })
      .catch(() => {});

    void getStatusFeed({ includeMuted: false })
      .then((res) => {
        if (!cancelled) {
          setHasUnviewedStatuses(res.results.some((g) => g.has_unviewed));
        }
      })
      .catch(() => {});


    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  // Global Presence & Notification WebSocket (/ws/presence/)
  // Global Presence & Notification WebSocket (/ws/presence/)
  useEffect(() => {
    if (!isAuthenticated) return undefined;

    const socket = createManagedSocket({
      path: "/ws/presence/",
      heartbeatPayload: { action: "presence.ping" },
      heartbeatIntervalMs: 25000,
      onStatusChange: setPresenceStatus,
      onEvent: (frame) => {
        const eventType = frame?.event || frame?.type;
        const payload = frame?.data || frame;

        if (eventType === "presence.update") {
          const uid = payload?.user_id;
          if (uid) {
            setOnlineUsers((prev) => ({
              ...prev,
              [uid]: {
                is_online: Boolean(payload.is_online),
                last_seen_at:
                  payload.last_seen_at ?? prev[uid]?.last_seen_at ?? null,
              },
            }));
          }
        } else if (eventType === "notification.new") {
          const rawNotif = payload?.notification || payload;
          const notif = normalizeNotification(rawNotif);
          if (!notif) return;

          if (notif.id && seenNotificationIdsRef.current.has(notif.id)) {
            return;
          }
          if (notif.id) {
            seenNotificationIdsRef.current.add(notif.id);
          }

          setUnreadNotificationsCount((c) => c + 1);
          setLatestNotification(notif);

          const notifConvId = notif.data?.conversation_id;
          if (!notifConvId || notifConvId !== activeChatIdRef.current) {
            void refreshConversations();
          }

          if (notif.title) {
            showToast(notif.title, "info");
          }
        } else if (eventType === "status.new") {
          setHasUnviewedStatuses(true);
          setStatusFeedVersion((v) => v + 1);
        }

      },
    });
    


    void socket.connect();
    return () => {
      socket.disconnect();
      setPresenceStatus("closed");
    };
  }, [isAuthenticated, refreshConversations, showToast]);

 // Active Conversation WebSocket (/ws/chat/<conversation_id>/)
  useEffect(() => {
    if (!isAuthenticated || !activeChatId) {
      chatSocketRef.current = null;
      return undefined;
    }

    const conversationId = activeChatId;
    const socket = createManagedSocket({
      path: `/ws/chat/${conversationId}/`,
      onStatusChange: setChatSocketStatus,
      onEvent: (frame) => {
        const eventType = frame?.event || frame?.type;
        const payload = frame?.data || frame;

        if (eventType === "connection.ready") {
          socket.send({ action: "message.delivered" });
          socket.send({ action: "message.read" });
          return;
        }

        if (eventType === "message.new") {
          const rawMsg = payload?.message || payload;
          const msg = normalizeMessage(rawMsg);
          if (!msg) return;

          setMessages((prev) => upsertMessage(prev, msg));

          // Clear typing indicator for the sender who just sent a message
          if (msg.sender_id) {
            setTypingByConversation((prev) => {
              const current = prev[conversationId] || {};
              if (!current[msg.sender_id]) return prev;
              const nextConv = { ...current };
              delete nextConv[msg.sender_id];
              return { ...prev, [conversationId]: nextConv };
            });
          }

          // Update conversation sidebar preview & order
          setConversations((prev) => {
            const exists = prev.some((c) => c.id === conversationId);
            if (!exists) {
              void refreshConversations();
              return prev;
            }
            const updated = prev.map((c) =>
              c.id === conversationId
                ? {
                    ...c,
                    last_message: rawMsg,
                    lastMessagePreview: msg.is_deleted
                      ? "This message was deleted"
                      : msg.content,
                    updated_at: msg.created_at,
                    unread_count: 0,
                  }
                : c,
            );
            return updated.sort((a, b) =>
              String(b.updated_at || "").localeCompare(
                String(a.updated_at || ""),
              ),
            );
          });

          // Acknowledge delivery & read if message is from someone else
          if (msg.sender_id && msg.sender_id !== userRef.current?.id) {
            socket.send({ action: "message.delivered" });
            socket.send({
              action: "message.read",
              up_to_message_id: msg.id,
            });
          }
          return;
        }

        if (eventType === "message.edited") {
          const rawMsg = payload?.message || payload;
          const edited = normalizeMessage(rawMsg);
          if (!edited) return;
          setMessages((prev) => upsertMessage(prev, edited));
          setConversations((prev) =>
            prev.map((c) =>
              c.id === conversationId && c.last_message?.id === edited.id
                ? { ...c, lastMessagePreview: edited.content }
                : c,
            ),
          );
          return;
        }

        if (eventType === "message.deleted") {
          const deletedId = payload?.message_id || payload?.id;
          if (!deletedId) return;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === deletedId
                ? { ...m, is_deleted: true, content: "" }
                : m,
            ),
          );
          setConversations((prev) =>
            prev.map((c) =>
              c.id === conversationId && c.last_message?.id === deletedId
                ? { ...c, lastMessagePreview: "This message was deleted" }
                : c,
            ),
          );
          return;
        }

        if (eventType === "typing.update") {
          const typerId = payload?.user_id;
          const isTyping = Boolean(payload?.is_typing);
          if (!typerId || typerId === userRef.current?.id) return;

          setTypingByConversation((prev) => {
            const current = { ...(prev[conversationId] || {}) };
            if (isTyping) {
              current[typerId] = {
                username: payload?.username || "Someone",
                updatedAt: Date.now(),
              };
            } else {
              delete current[typerId];
            }
            return { ...prev, [conversationId]: current };
          });
          return;
        }

        if (eventType === "receipt.updated") {
          const status =
            payload?.status || (payload?.read_at ? "read" : "delivered");
          const upToId = payload?.up_to_message_id || payload?.message_id || null;

          setMessages((prev) =>
            prev.map((m) => {
              if (m.sender_id !== userRef.current?.id) return m;
              if (upToId && m.id === upToId) {
                return { ...m, status };
              }
              if (!upToId && m.status !== "read") {
                return { ...m, status };
              }
              return m;
            }),
          );
          return;
        }
        if (eventType === "error") {
          const errMsg = payload?.detail || payload?.message;
          if (errMsg) showToast(errMsg, "error");
        }
      },
    });

    chatSocketRef.current = socket;
    void socket.connect();

    return () => {
      socket.disconnect();
      setChatSocketStatus("closed");
      if (chatSocketRef.current === socket) {
        chatSocketRef.current = null;
      }
    };
  }, [isAuthenticated, activeChatId, refreshConversations, showToast]);

  const openChat = useCallback((id) => {
    setActiveChatId(id);
    setMobileView("chat");
    if (id) {
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? { ...c, unread_count: 0 } : c)),
      );
    }
  }, []);

  const closeChat = useCallback(() => {
    setMobileView("list");
  }, []);

  /**
   * Sends a text message with optimistic rendering and client_msg_id deduplication.
   * Uses the live WebSocket when connected, falling back cleanly to REST.
   */
  const sendChatMessage = useCallback(
    async (conversationId, { content, replyTo = null }) => {
      const cleanContent = String(content || "").trim();
      if (!cleanContent || !conversationId) return null;

      const clientMsgId = generateClientMsgId();
      const nowIso = new Date().toISOString();
      const me = userRef.current;

      const optimisticMsg = normalizeMessage({
        id: `temp-${clientMsgId}`,
        conversation_id: conversationId,
        client_msg_id: clientMsgId,
        sender: me,
        sender_id: me?.id,
        content: cleanContent,
        reply_to_id: replyTo?.id || null,
        reply_to: replyTo || null,
        status: "sending",
        created_at: nowIso,
        optimistic: true,
      });

      setMessages((prev) => upsertMessage(prev, optimisticMsg));
      setConversations((prev) =>
        prev
          .map((c) =>
            c.id === conversationId
              ? {
                  ...c,
                  lastMessagePreview: cleanContent,
                  updated_at: nowIso,
                  unread_count: 0,
                }
              : c,
          )
          .sort((a, b) =>
            String(b.updated_at || "").localeCompare(
              String(a.updated_at || ""),
            ),
          ),
      );

      const wsSent =
        conversationId === activeChatIdRef.current &&
        chatSocketRef.current?.send({
          action: "message.send",
          content: cleanContent,
          client_msg_id: clientMsgId,
          ...(replyTo?.id ? { reply_to_id: replyTo.id } : {}),
        });

      if (wsSent) {
        return optimisticMsg;
      }

      try {
        const confirmed = await sendMessageRest(conversationId, {
          content: cleanContent,
          reply_to_id: replyTo?.id || null,
          client_msg_id: clientMsgId,
        });
        setMessages((prev) => upsertMessage(prev, confirmed));
        return confirmed;
      } catch (err) {
        setMessages((prev) =>
          prev.filter((m) => m.client_msg_id !== clientMsgId),
        );
        throw err;
      }
    },
    [],
  );

  const editChatMessage = useCallback(
    async (conversationId, messageId, newContent) => {
      const clean = String(newContent || "").trim();
      if (!clean) return;

      const wsSent =
        conversationId === activeChatIdRef.current &&
        chatSocketRef.current?.send({
          action: "message.edit",
          message_id: messageId,
          content: clean,
        });

      if (!wsSent) {
        const updated = await editMessageRest(messageId, clean);
        setMessages((prev) => upsertMessage(prev, updated));
      }
    },
    [],
  );

  const removeMessageForMe = useCallback(async (messageId) => {
    await deleteMessageForMe(messageId);
    setMessages((prev) => prev.filter((m) => m.id !== messageId));
  }, []);

  const removeMessageForEveryone = useCallback(
    async (conversationId, messageId) => {
      const wsSent =
        conversationId === activeChatIdRef.current &&
        chatSocketRef.current?.send({
          action: "message.delete",
          message_id: messageId,
        });

      if (!wsSent) {
        await deleteMessageForEveryone(messageId);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId ? { ...m, is_deleted: true, content: "" } : m,
          ),
        );
      }
    },
    [],
  );

  const sendTyping = useCallback((conversationId, isTyping) => {
    if (conversationId !== activeChatIdRef.current) return;
    chatSocketRef.current?.send({
      action: isTyping ? "typing.start" : "typing.stop",
    });
  }, []);

  const acknowledgeConversationRead = useCallback(
    async (conversationId, upToMessageId = null) => {
      if (!conversationId) return;
      setConversations((prev) =>
        prev.map((c) =>
          c.id === conversationId ? { ...c, unread_count: 0 } : c,
        ),
      );
      const wsSent =
        conversationId === activeChatIdRef.current &&
        chatSocketRef.current?.send({
          action: "message.read",
          ...(upToMessageId ? { up_to_message_id: upToMessageId } : {}),
        });
      if (!wsSent) {
        await markConversationRead(conversationId, upToMessageId).catch(() => {});
      }
      await markConversationDelivered(conversationId).catch(() => {});
    },
    [],
  );

  const setConversationMuted = useCallback(async (conversationId, isMuted) => {
    await toggleConversationMute(conversationId, isMuted);
    setConversations((prev) =>
      prev.map((c) =>
        c.id === conversationId ? { ...c, is_muted: Boolean(isMuted) } : c,
      ),
    );
  }, []);

  const value = useMemo(
    () => ({
      activeChatId,
      mobileView,
      openChat,
      closeChat,
      conversations,
      setConversations,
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
      setUnreadNotificationsCount,
      latestNotification,
      hasUnviewedStatuses,
      setHasUnviewedStatuses,
      statusFeedVersion,
      bumpStatusFeedVersion,
      sendChatMessage,
      editChatMessage,
      removeMessageForMe,
      removeMessageForEveryone,
      sendTyping,
      acknowledgeConversationRead,
      setConversationMuted,
    }),
    [
      activeChatId,
      mobileView,
      openChat,
      closeChat,
      conversations,
      conversationsLoading,
      conversationsError,
      refreshConversations,
      messages,
      typingByConversation,
      onlineUsers,
      presenceStatus,
      chatSocketStatus,
      unreadNotificationsCount,
      latestNotification,
      hasUnviewedStatuses,
      statusFeedVersion,
      bumpStatusFeedVersion,
      sendChatMessage,
      editChatMessage,
      removeMessageForMe,
      removeMessageForEveryone,
      sendTyping,
      acknowledgeConversationRead,
      setConversationMuted,
    ],
  );


  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useChatUI() {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error("useChatUI must be used inside <ChatProvider>");
  return ctx;
}

