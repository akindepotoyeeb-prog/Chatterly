import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronDown,
  CircleDashed,
  CircleHelp,
  Clock,
  FileText,
  Film,
  Image as ImageIcon,
  Info,
  LogOut,
  MessageCircle,
  MoreHorizontal,
  Paperclip,
  Pencil,
  PencilLine,
  Reply,
  Search,
  Forward,
  Mic,
  Send,
  Settings,
  Smile,
  Trash2,
  Users,
  Pin,
  Phone,
  Video,
  EyeOff,
  Lock,
  // LockOpen,
  ShieldCheck,
  Timer,
  Flag,
  KeyRound,
  X,
} from "lucide-react";

import Avatar from "../components/common/Avatar.jsx";
import Logo from "../components/common/Logo.jsx";
import ThemeToggle from "../components/common/ThemeToggle.jsx";
import Modal from "../components/common/Modal.jsx";
import GroupInfoDrawer from "../components/chat/GroupInfoDrawer.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useChatUI } from "../context/ChatContext.jsx";
import { useToast } from "../context/ToastContext.jsx";
import { useCall } from "../context/CallContext.jsx";

import MessageAttachments from "../components/chat/MessageAttachments.jsx";
import ActiveGroupCallBanner from "../components/calls/ActiveGroupCallBanner.jsx";
import ImageLightboxModal from "../components/chat/ImageLightboxModal.jsx";
import VoiceRecorderBar from "../components/chat/VoiceRecorderBar.jsx";
import ForwardMessageModal from "../components/chat/ForwardMessageModal.jsx";
import MessageSearchDrawer from "../components/chat/MessageSearchDrawer.jsx";
import PinnedMessagesBar from "../components/chat/PinnedMessagesBar.jsx";
import ReportModal from "../components/common/ReportModal.jsx";

import { 
  encryptBytesForParticipants, 
  getLocalDeviceState 
} from "../utils/cryptoEngine.js"

import { getUserKeyBundlesRest } from "../services/securityService.js"

import "../styles/dashboard.css";

import AttachmentComposerTray from "../components/chat/AttachmentComposerTray.jsx";
import {
  MAX_CHAT_ATTACHMENTS,
  MAX_CHAT_DOCUMENT_BYTES,
  MAX_CHAT_IMAGE_BYTES,
  MAX_CHAT_VIDEO_BYTES,
  ALLOWED_CHAT_REACTION_EMOJIS,
  MESSAGE_TYPE_LABELS,
  getPinnedMessages,
  pinMessageRest,
  unpinMessageRest,
  getMessages,
  uploadAttachmentMessage,
} from "../services/messageService.js";
import "../styles/chat-attachments.css";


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

  const [lightboxAttachment, setLightboxAttachment] = useState(null);
  const [recordingVoice, setRecordingVoice] = useState(false);

  const [pinnedMessages, setPinnedMessages] = useState([]);
  const [reactingMsgId, setReactingMsgId] = useState(null);
  const [forwardingMsg, setForwardingMsg] = useState(null);
  const [searchDrawerOpen, setSearchDrawerOpen] = useState(false);
  const [highlightedMsgId, setHighlightedMsgId] = useState(null);
  const { callPhase, startOutgoingCall } = useCall();

  const [reportTarget, setReportTarget] = useState(null);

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
    appendConfirmedMessage,
    sendChatMessage,
    reactToChatMessage,
    pinnedVersion,
    editChatMessage,
    removeMessageForMe,
    removeMessageForEveryone,
    sendTyping,
    acknowledgeConversationRead,
    setConversationMuted,
    hydrateDecryptedMessages,
    e2eeByConversation,
    // toggleConversationE2EE,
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

  const [pendingAttachments, setPendingAttachments] = useState([]);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  const cancelUploadRef = useRef(null);
  const photoInputRef = useRef(null);
  const videoInputRef = useRef(null);
  const docInputRef = useRef(null);

  const [viewOnceSelected, setViewOnceSelected] = useState(false);
  const [safetyModalOpen, setSafetyModalOpen] = useState(false);
  const [safetyInfo, setSafetyInfo] = useState({ myFingerprint: "", peerDevices: [] });


  useEffect(() => {
    return () => {
      pendingAttachments.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
    };
  }, [pendingAttachments]);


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

  const e2eeEnabled = selectedChat ? (e2eeByConversation[selectedChat.id] ?? false) : false;

  useEffect(() => {
    if (!activeConversationId) return undefined;
    let cancelled = false;

    getMessages(activeConversationId, { page: 1, pageSize: 30 })
      .then(async (res) => {
        if (cancelled) return;
        const hydrated = await hydrateDecryptedMessages(res.messages);
        if (cancelled) return;
        setMessages(hydrated);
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
  }, [activeConversationId, hydrateDecryptedMessages, setMessages, acknowledgeConversationRead]);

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
      .then(async (res) => {
        if (cancelled) return;
        const hydrated = await hydrateDecryptedMessages(res.messages);
        if (!cancelled) setMessages(hydrated);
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
  }, [activeConversationId, hydrateDecryptedMessages, setMessages, acknowledgeConversationRead]);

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

  useEffect(() => {
    if (!activeConversationId) return undefined;
    let cancelled = false;

    getPinnedMessages(activeConversationId)
      .then((res) => {
        if (!cancelled) setPinnedMessages(res.results);
      })
      .catch(() => {
        if (!cancelled) setPinnedMessages([]);
      });

    return () => {
      cancelled = true;
    };
  }, [activeConversationId, pinnedVersion]);

  const conversationsById = useMemo(() => {
    const map = new Map();
    conversations.forEach((c) => map.set(c.id, c));
    return map;
  }, [conversations]);

  const canManagePins = Boolean(
    selectedChat &&
      (selectedChat.type === "direct" ||
        selectedChat.my_role === "owner" ||
        selectedChat.my_role === "admin"),
  );

  function jumpToMessage(targetMessageId) {
    if (!targetMessageId || !scrollAreaRef.current) return;
    const rowEl = scrollAreaRef.current.querySelector(
      `[data-message-id="${targetMessageId}"]`,
    );
    if (!rowEl) {
      showToast("Original message is deleted or in older history.", "info");
      return;
    }
    rowEl.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedMsgId(targetMessageId);
    window.setTimeout(() => {
      setHighlightedMsgId((prev) => (prev === targetMessageId ? null : prev));
    }, 2200);
  }

  async function handleToggleReaction(message, emoji) {
    if (!selectedChat || !message || message.is_deleted) return;
    setReactingMsgId(null);
    const mine = (message.reactions || []).find((r) => r.user_id === user?.id);
    const nextEmoji = mine?.emoji === emoji ? "" : emoji;
    try {
      await reactToChatMessage(selectedChat.id, message.id, nextEmoji);
    } catch (err) {
      showToast(err?.message || "Could not update reaction.", "error");
    }
  }

  async function handlePinToggle(message) {
    setOpenMenuMsgId(null);
    if (!selectedChat || !message) return;
    try {
      if (message.is_pinned) {
        await unpinMessageRest(selectedChat.id, message.id);
        showToast("Message unpinned.", "info");
      } else {
        await pinMessageRest(selectedChat.id, message.id);
        showToast("Message pinned to chat.", "success");
      }
      const res = await getPinnedMessages(selectedChat.id);
      setPinnedMessages(res.results);
    } catch (err) {
      showToast(err?.message || "Could not update pin.", "error");
    }
  }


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

  async function handleOpenSafetyModal() {
    if (!selectedChat || !user?.id) return;
    const localDev = await getLocalDeviceState(user.id);
    const otherUsers = (selectedChat.participants || []).filter((p) => p.id !== user.id);
    const bundleLists = await Promise.all(
      otherUsers.map((u) => getUserKeyBundlesRest(u.id).catch(() => [])),
    );
    setSafetyInfo({
      myFingerprint: localDev?.fingerprint || "Not registered yet",
      peerDevices: bundleLists.flat(),
    });
    setSafetyModalOpen(true);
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

  function handleFilesPicked(event, category) {
    const picked = Array.from(event.target.files || []);
    event.target.value = "";
    setAttachMenuOpen(false);
    if (picked.length === 0) return;

    const remainingSlots = MAX_CHAT_ATTACHMENTS - pendingAttachments.length;
    if (remainingSlots <= 0) {
      showToast(`You can attach up to ${MAX_CHAT_ATTACHMENTS} files per message.`, "error");
      return;
    }

    const maxBytes =
      category === "image"
        ? MAX_CHAT_IMAGE_BYTES
        : category === "video"
          ? MAX_CHAT_VIDEO_BYTES
          : MAX_CHAT_DOCUMENT_BYTES;

    const nextItems = [];
    for (const file of picked.slice(0, remainingSlots)) {
      if (file.size <= 0) {
        showToast(`"${file.name}" is empty.`, "error");
        continue;
      }
      if (file.size > maxBytes) {
        showToast(`"${file.name}" exceeds the size limit.`, "error");
        continue;
      }
      nextItems.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        category,
        previewUrl: category === "image" ? URL.createObjectURL(file) : null,
      });
    }

    if (nextItems.length > 0) {
      setPendingAttachments((prev) => [...prev, ...nextItems]);
    }
  }

  function handleRemovePendingAttachment(id) {
    setPendingAttachments((prev) => {
      const target = prev.find((x) => x.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((x) => x.id !== id);
    });
  }

  async function handleSend(event) {
    event.preventDefault();
    const text = draft.trim();
    const hasFiles = pendingAttachments.length > 0;
    if ((!text && !hasFiles) || !selectedChat || sending) return;

    if (typingTimeoutRef.current) {
      window.clearTimeout(typingTimeoutRef.current);
    }
    sendTyping(selectedChat.id, false);

    setSending(true);
    setUploadProgress(0);
    const currentReply = replyTo;
    const filesToSend = pendingAttachments;

    const currentViewOnce = viewOnceSelected;
    setDraft("");
    setReplyTo(null);
    setPendingAttachments([]);
    setViewOnceSelected(false);
    if (composerRef.current) {
      composerRef.current.style.height = "auto";
    }

    try {
      if (hasFiles) {
        let uploadFiles = filesToSend.map((item) => item.file);
        let encMeta = null;

        if (e2eeEnabled && user?.id) {
          const participantUserIds = (selectedChat.participants || []).map((p) => p.id);
          if (uploadFiles.length === 1) {
            const rawBuf = await uploadFiles[0].arrayBuffer();
            const enc = await encryptBytesForParticipants({
              senderUserId: user.id,
              participantUserIds,
              plainBytes: new Uint8Array(rawBuf),
              epoch: selectedChat.encryptionEpoch || 1,
            });
            if (enc.noRecipientDevices) {
              throw new Error(
                "Recipient hasn't set up encryption keys yet. Click the lock icon at the top to send standard media.",
              );
            }
            const cipherBytes = Uint8Array.from(
              atob(enc.envelope.ciphertext),
              (c) => c.charCodeAt(0),
            );
            uploadFiles = [
              new File([cipherBytes], uploadFiles[0].name, {
                type: "application/octet-stream",
              }),
            ];
            encMeta = {
              is_encrypted: true,
              encryption_version: 1,
              sender_device_id: enc.senderDeviceId,
              encrypted_payload: enc.envelope,
            };
          }
        }

        const confirmed = await uploadAttachmentMessage(selectedChat.id, {
          files: uploadFiles,
          content: encMeta ? "" : text,
          reply_to_id: currentReply?.id || null,
          is_view_once: currentViewOnce,
          ...(encMeta || {}),
          onProgress: setUploadProgress,
          onCancelReady: (cancelFn) => {
            cancelUploadRef.current = cancelFn;
          },
        });
        filesToSend.forEach((item) => {
          if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
        });
        appendConfirmedMessage(selectedChat.id, confirmed);
      } else {
        await sendChatMessage(selectedChat.id, {
          content: text,
          replyTo: currentReply,
        });
      }
    } catch (err) {
      setDraft(text);
      setReplyTo(currentReply);
      setPendingAttachments(filesToSend);
      setViewOnceSelected(currentViewOnce);
      showToast(err?.message || "Message could not be sent.", "error");
    } finally {

      cancelUploadRef.current = null;
      setSending(false);
      setUploadProgress(0);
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

  async function handleSendVoiceNote({ file, durationSeconds, waveform }) {
    if (!selectedChat || sending) return;
    setSending(true);
    const currentReply = replyTo;
    setRecordingVoice(false);
    setReplyTo(null);

    try {
      const confirmed = await uploadAttachmentMessage(selectedChat.id, {
        files: [file],
        attachment_type: "voice",
        reply_to_id: currentReply?.id || null,
        duration_seconds: durationSeconds,
        waveform,
      });
      appendConfirmedMessage(selectedChat.id, confirmed);
    } catch (err) {
      showToast(err?.message || "Could not send voice note.", "error");
    } finally {
      setSending(false);
    }
  }

  return (
    
    <main
      className="dashboard-shell"
      onClick={() => {
        if (openMenuMsgId) setOpenMenuMsgId(null);
        if (reactingMsgId) setReactingMsgId(null);
      }}
    >

      <aside className="dashboard-rail" aria-label="Main navigation">
        <div className="dashboard-rail-logo" onClick={() => navigate("/app")} title="Chatterly">
          <Logo showName={false} />
        </div>
        <button
          className="rail-button rail-button-active"
          onClick={() => navigate("/app")}
          aria-label="Chats"
          title="Chats"
        >
          <MessageCircle size={20} />
        </button>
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
        <button
          className="rail-button"
          onClick={() => navigate("/app/contacts")}
          aria-label="Friends & Contacts"
          title="Friends & Contacts"
        >
          <Users size={20} />
        </button>
        <button
          className="rail-button"
          onClick={() => navigate("/app/calls")}
          aria-label="Call history"
          title="Call history"
        >
          <Phone size={20} />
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
        <div className="dashboard-rail-spacer" />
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
          className="rail-button"
          onClick={() => navigate("/app/security")}
          aria-label="Security & devices"
          title="Security & devices"
        >
          <KeyRound size={20} />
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
                <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span>{selectedChat.displayTitle}</span>
                  {selectedChat.disappearingSeconds && (
                    <span
                      title="Disappearing messages enabled"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 3,
                        fontSize: "0.68rem",
                        padding: "1px 6px",
                        borderRadius: 999,
                        background: "var(--accent-soft)",
                        color: "var(--accent-strong)",
                      }}
                    >
                      <Timer size={11} />
                    </span>
                  )}
                </strong>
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

            </header>
            <header>
              <div className="chat-topbar-actions">
                <button
                  type="button"
                  className="dashboard-icon-button"
                  disabled={callPhase !== "idle"}
                  onClick={() =>
                    void startOutgoingCall({
                      conversationId: selectedChat.id,
                      callType: "voice",
                    })
                  }
                  aria-label="Start voice call"
                  title="Voice call"
                >
                  <Phone size={18} />
                </button>
                <button
                  type="button"
                  className="dashboard-icon-button"
                  disabled={callPhase !== "idle"}
                  onClick={() =>
                    void startOutgoingCall({
                      conversationId: selectedChat.id,
                      callType: "video",
                    })
                  }
                  aria-label="Start video call"
                  title="Video call"
                >
                  <Video size={18} />
                </button>
                <button
                  type="button"
                  className={`dashboard-icon-button ${searchDrawerOpen ? "is-active" : ""}`}
                  onClick={() => {
                     setSearchDrawerOpen((prev) => !prev);
                    setDrawerOpen(false);
                  }}
                  aria-label="Search messages"
                  title="Search messages"
                >
                  <Search size={18} />
                </button>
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
                  onClick={() => {
                    setDrawerOpen((prev) => !prev);
                    setSearchDrawerOpen(false);
                  }}
                  aria-label="Conversation info"
                  title="Conversation & group details"
                >
                  <Info size={18} />
                </button>
                {/* <button
                  type="button"
                  className={`dashboard-icon-button ${e2eeEnabled ? "is-active" : ""}`}
                  onClick={() => toggleConversationE2EE(selectedChat.id)}
                  aria-label={e2eeEnabled ? "End-to-end encryption enabled" : "Standard encryption mode"}
                  title={e2eeEnabled ? "E2EE enabled (click to switch)" : "E2EE off (click to enable)"}
                >
                  {e2eeEnabled ? <Lock size={18} /> : <LockOpen size={18} />}
                </button> */}
                <button
                  type="button"
                  className="dashboard-icon-button"
                  onClick={() => void handleOpenSafetyModal()}
                  aria-label="Verify encryption keys"
                  title="Verify safety numbers"
                >
                  <ShieldCheck size={18} />
                </button>

              </div>
            </header>

            <ActiveGroupCallBanner conversation={selectedChat} />

            <PinnedMessagesBar
              pins={pinnedMessages}
              canManagePins={canManagePins}
              onJumpToMessage={jumpToMessage}
              onUnpin={async (msgId) => {
                await unpinMessageRest(selectedChat.id, msgId);
                const res = await getPinnedMessages(selectedChat.id);
                setPinnedMessages(res.results);
                showToast("Message unpinned.", "info");
              }}
            />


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

                const myReaction = (message.reactions || []).find(
                  (r) => r.user_id === user?.id,
                )?.emoji;
                const reactionGroups = Object.values(
                  (message.reactions || []).reduce((acc, r) => {
                    if (!acc[r.emoji]) {
                      acc[r.emoji] = { emoji: r.emoji, count: 0, users: [] };
                    }
                    acc[r.emoji].count += 1;
                    acc[r.emoji].users.push(r.username);
                    return acc;
                  }, {}),
                );

                return (
                  <div
                    key={message.id || message.client_msg_id}
                    data-message-id={message.id}
                    className={`message-row ${own ? "message-row-own" : ""} ${highlightedMsgId === message.id ? "message-row-highlighted" : ""}`}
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
                              <div
                                className={`message-reply-quote ${!message.reply_to.is_deleted ? "is-clickable" : ""}`}
                                onClick={() =>
                                  !message.reply_to.is_deleted &&
                                  jumpToMessage(message.reply_to.id)
                                }
                              >
                                <strong>{message.reply_to.sender_name}</strong>
                                <span>{message.reply_to.content}</span>
                              </div>
                            )}


                            {message.forwarded && !message.is_deleted && (
                              <div className="message-forwarded-badge">
                                <Forward size={12} />
                                <span>
                                  Forwarded
                                  {message.forwarded_from?.original_sender_username
                                    ? ` from @${message.forwarded_from.original_sender_username}`
                                    : ""}
                                </span>
                              </div>
                            )}

                            {!message.is_deleted && message.attachments?.length > 0 && (
                              <MessageAttachments
                                attachments={message.attachments}
                                isOwn={own}
                                userId={user?.id}
                                encryptedPayload={message.encrypted_payload}
                                onOpenImage={setLightboxAttachment}
                              />
                            )}



                            {message.is_deleted ? (
                              <span>This message was deleted</span>
                            ) : (
                              message.content
                            )}
                          </div>

                          {!message.optimistic && !message.is_deleted && (
                            <div
                              className="msg-reaction-trigger"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                className="msg-menu-btn"
                                onClick={() =>
                                  setReactingMsgId(
                                    reactingMsgId === message.id ? null : message.id,
                                  )
                                }
                                aria-label="React to message"
                              >
                                <Smile size={15} />
                              </button>

                              {reactingMsgId === message.id && (
                                <div className="msg-emoji-popover" role="group">
                                  {ALLOWED_CHAT_REACTION_EMOJIS.map((emoji) => (
                                    <button
                                      key={emoji}
                                      type="button"
                                      className={`msg-emoji-choice ${myReaction === emoji ? "is-selected" : ""}`}
                                      onClick={() =>
                                        handleToggleReaction(message, emoji)
                                      }
                                    >
                                      {emoji}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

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

                                  {!message.is_deleted && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setForwardingMsg(message);
                                        setOpenMenuMsgId(null);
                                      }}
                                    >
                                      <Forward size={13} /> Forward
                                    </button>
                                  )}

                                  {!message.is_deleted && canManagePins && (
                                    <button
                                      type="button"
                                      onClick={() => handlePinToggle(message)}
                                    >
                                      <Pin size={13} />{" "}
                                      {message.is_pinned ? "Unpin" : "Pin"}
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

                                  {!own && !message.is_deleted && (
                                    <button
                                      type="button"
                                      className="msg-menu-danger"
                                      onClick={() => {
                                        setReportTarget({
                                          messageId: message.id,
                                          userId: message.sender_id,
                                          label: message.sender_name,
                                        });
                                        setOpenMenuMsgId(null);
                                      }}
                                    >
                                      <Flag size={13} /> Report message
                                    </button>
                                  )}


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

                      {!message.is_deleted && reactionGroups.length > 0 && (
                        <div className="msg-reactions-row">
                          {reactionGroups.map((grp) => (
                            <button
                              key={grp.emoji}
                              type="button"
                              className={`msg-reaction-chip ${myReaction === grp.emoji ? "is-mine" : ""}`}
                              title={grp.users.join(", ")}
                              onClick={() =>
                                handleToggleReaction(message, grp.emoji)
                              }
                            >
                              <span>{grp.emoji}</span>
                              <span>{grp.count}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="message-meta">
                        {message.is_encrypted && !message.is_deleted && (
                          <span title="End-to-end encrypted">
                            <Lock size={10} />
                          </span>
                        )}
                        {message.expires_at && !message.is_deleted && (
                          <span title="Disappearing message">
                            <Timer size={10} />
                          </span>
                        )}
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
                    <span>
                      {replyTo.content ||
                        MESSAGE_TYPE_LABELS[replyTo.message_type] ||
                        "Attachment"}
                    </span>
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

              {pendingAttachments.length === 1 && (pendingAttachments[0].category === "image" || pendingAttachments[0].category === "video") && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    margin: "0 18px 6px",
                    padding: "6px 12px",
                    borderRadius: 10,
                    background: "var(--surface)",
                    border: "1px solid var(--border)",
                    fontSize: "0.74rem",
                  }}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <EyeOff size={14} />
                    <span>View-once media (disappears after recipient opens it)</span>
                  </span>
                  <button
                    type="button"
                    className={viewOnceSelected ? "primary-action" : "secondary-action"}
                    style={{ padding: "4px 10px" }}
                    onClick={() => setViewOnceSelected((prev) => !prev)}
                  >
                    {viewOnceSelected ? "View-once ON" : "Off"}
                  </button>
                </div>
              )}


              <AttachmentComposerTray
                items={pendingAttachments}
                uploading={sending && pendingAttachments.length > 0}
                uploadProgress={uploadProgress}
                onRemove={handleRemovePendingAttachment}
                onCancelUpload={() => cancelUploadRef.current?.()}
              />

              {recordingVoice ? (
                <VoiceRecorderBar
                  disabled={sending}
                  onCancel={() => setRecordingVoice(false)}
                  onSendVoice={handleSendVoiceNote}
                />
              ) : (
                <form className="message-composer" onSubmit={handleSend}>
                  <div className="composer-attach-wrap">
                    <button
                      type="button"
                      className="composer-tool"
                      onClick={() => setAttachMenuOpen((prev) => !prev)}
                      disabled={sending}
                      aria-label="Attach files"
                      title="Attach photos, videos, or documents"
                    >
                      <Paperclip size={18} />
                    </button>

                    {attachMenuOpen && (
                      <div className="composer-attach-menu" role="menu">
                        <button
                          type="button"
                          onClick={() => photoInputRef.current?.click()}
                        >
                          <ImageIcon size={16} /> Photos
                        </button>
                        <button
                          type="button"
                          onClick={() => videoInputRef.current?.click()}
                        >
                          <Film size={16} /> Videos
                        </button>
                        <button
                          type="button"
                          onClick={() => docInputRef.current?.click()}
                        >
                          <FileText size={16} /> Documents
                        </button>
                      </div>
                    )}

                    <input
                      ref={photoInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      className="sr-only"
                      onChange={(e) => handleFilesPicked(e, "image")}
                    />
                    <input
                      ref={videoInputRef}
                      type="file"
                      accept="video/mp4,video/quicktime,video/webm,video/x-m4v"
                      multiple
                      className="sr-only"
                      onChange={(e) => handleFilesPicked(e, "video")}
                    />
                    <input
                      ref={docInputRef}
                      type="file"
                      accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"
                      multiple
                      className="sr-only"
                      onChange={(e) => handleFilesPicked(e, "document")}
                    />
                  </div>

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
                    placeholder={
                      pendingAttachments.length > 0
                        ? "Add a caption (optional)…"
                        : `Message ${selectedChat.displayTitle}…`
                    }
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

                  {!draft.trim() && pendingAttachments.length === 0 ? (
                    <button
                      type="button"
                      className="composer-tool"
                      onClick={() => setRecordingVoice(true)}
                      disabled={sending}
                      aria-label="Record voice note"
                      title="Record voice note"
                    >
                      <Mic size={19} />
                    </button>
                  ) : (
                    <button
                      className="composer-send"
                      type="submit"
                      disabled={sending}
                      aria-label="Send message"
                    >
                      {sending ? (
                        <span className="send-spinner" />
                      ) : (
                        <Send size={18} />
                      )}
                    </button>
                  )}
                </form>
              )}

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

      {selectedChat && searchDrawerOpen ? (
        <MessageSearchDrawer
          open={searchDrawerOpen}
          activeConversationId={selectedChat.id}
          conversationsById={conversationsById}
          onClose={() => setSearchDrawerOpen(false)}
          onSelectResult={(msg) => {
            setSearchDrawerOpen(false);
            if (msg.conversation_id !== selectedChat.id) {
              openChat(msg.conversation_id);
            } else {
              jumpToMessage(msg.id);
            }
          }}
        />
      ) : selectedChat && drawerOpen ? (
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
          onOpenImage={setLightboxAttachment}
          onJumpToMessage={(msgId) => {
            setDrawerOpen(false);
            jumpToMessage(msgId);
          }}
        />
      ) : (
        <aside className="dashboard-right-panel">
          <div className="right-panel-top">
            <span className="right-panel-dot" /> ACCOUNT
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

      <ImageLightboxModal
        attachment={lightboxAttachment}
        onClose={() => setLightboxAttachment(null)}
      />
      
      <Modal
        open={safetyModalOpen}
        title="Verify encryption safety numbers"
        onClose={() => setSafetyModalOpen(false)}
      >
        <div style={{ display: "grid", gap: 14 }}>
          <p className="muted" style={{ fontSize: "0.8rem" }}>
            Compare these cryptographic fingerprints with your contact to verify
            that your end-to-end encrypted messages are not intercepted.
          </p>

          <div className="workspace-card" style={{ padding: 12 }}>
            <strong style={{ display: "block", fontSize: "0.75rem", marginBottom: 4 }}>
              Your device fingerprint
            </strong>
            <code style={{ fontSize: "0.82rem", letterSpacing: "0.06em" }}>
              {safetyInfo.myFingerprint}
            </code>
          </div>

          <div className="workspace-card" style={{ padding: 12, display: "grid", gap: 8 }}>
            <strong style={{ fontSize: "0.75rem" }}>
              Recipient registered devices ({safetyInfo.peerDevices.length})
            </strong>
            {safetyInfo.peerDevices.length === 0 ? (
              <small className="muted">
                No encryption devices registered by this recipient yet.
              </small>
            ) : (
              safetyInfo.peerDevices.map((dev) => (
                <div
                  key={dev.device_id}
                  style={{
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: "var(--surface-alt)",
                  }}
                >
                  <strong style={{ display: "block", fontSize: "0.76rem" }}>
                    {dev.device_name}
                  </strong>
                  <code style={{ fontSize: "0.78rem", letterSpacing: "0.05em" }}>
                    {dev.fingerprint}
                  </code>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      <ForwardMessageModal
        message={forwardingMsg}
        conversations={conversations}
        onClose={() => setForwardingMsg(null)}
        onForwarded={() => {
          void refreshConversations();
        }}
      />
      <ReportModal
        target={reportTarget}
        onClose={() => setReportTarget(null)}
      />

    </main>
  );
}

