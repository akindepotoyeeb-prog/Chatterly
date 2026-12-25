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
import { useChatUI } from "./ChatContext.jsx";
import { useToast } from "./ToastContext.jsx";
import { useWebRTCCall } from "../hooks/useWebRTCCall.js";
import {
  acceptCallRest,
  cancelCallRest,
  endCallRest,
  getCallDetail,
  getIceServersConfig,
  initiateCallRest,
  joinGroupCallRest,
  leaveGroupCallRest,
  rejectCallRest,
} from "../services/callService.js";
import { createManagedSocket } from "../services/socket.js";
import IncomingCallModal from "../components/calls/IncomingCallModal.jsx";
import ActiveCallOverlay from "../components/calls/ActiveCallOverlay.jsx";
import "../styles/calls.css";


const CallContext = createContext(null);

export function CallProvider({ children }) {
  const { user, isAuthenticated } = useAuth();
  const { subscribePresenceEvents } = useChatUI();
  const { showToast } = useToast();

  // callPhase: "idle" | "outgoing" | "incoming" | "connecting" | "active"
  const [callPhase, setCallPhase] = useState("idle");
  const [activeCall, setActiveCall] = useState(null);
  const [incomingCall, setIncomingCall] = useState(null);
  const [isMinimized, setIsMinimized] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [peerMediaStates, setPeerMediaStates] = useState({}); // { [userId]: { is_muted, is_camera_on, is_screen_sharing } }

  const callSocketRef = useRef(null);
  const activeCallRef = useRef(null);
  const callPhaseRef = useRef("idle");
  const userRef = useRef(user);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    callPhaseRef.current = callPhase;
  }, [callPhase]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const sendCallSignal = useCallback((payload) => {
    return callSocketRef.current?.send(payload) ?? false;
  }, []);

  const broadcastMediaState = useCallback(
    (state) => {
      sendCallSignal({ action: "call.media_state", ...state });
    },
    [sendCallSignal],
  );

  const broadcastScreenShare = useCallback(
    (isSharing) => {
      sendCallSignal({ action: "call.screen_share", is_screen_sharing: isSharing });
    },
    [sendCallSignal],
  );

  const rtc = useWebRTCCall({
    onSendSignal: sendCallSignal,
    onMediaStateBroadcast: broadcastMediaState,
    onScreenShareBroadcast: broadcastScreenShare,
  });

  const resetCallState = useCallback(() => {
    if (callSocketRef.current) {
      callSocketRef.current.disconnect();
      callSocketRef.current = null;
    }
    rtc.cleanupMediaAndPeers();
    setCallPhase("idle");
    setActiveCall(null);
    setIncomingCall(null);
    setIsMinimized(false);
    setElapsedSeconds(0);
    setPeerMediaStates({});
  }, [rtc]);

  // Live call duration timer once active
  useEffect(() => {
    if (callPhase !== "active") return undefined;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [callPhase]);

  // Listen to global /ws/presence/ call events
  useEffect(() => {
    if (!isAuthenticated) return undefined;

    return subscribePresenceEvents((eventType, payload) => {
      if (eventType === "call.incoming") {
        if (!payload?.call_id) return;
        // Do not interrupt an existing live or outgoing call
        if (callPhaseRef.current !== "idle") {
          void rejectCallRest(payload.call_id).catch(() => {});
          return;
        }
        setIncomingCall(payload);
        setCallPhase("incoming");
      } else if (eventType === "call.accepted") {
        const current = activeCallRef.current;
        if (current && payload?.call_id === current.id) {
          setCallPhase("active");
          if (payload.user_id && payload.user_id !== userRef.current?.id) {
            void rtc.createAndSendOffer(payload.user_id).catch(() => {});
          }
        }
      } else if (eventType === "call.rejected") {
        const current = activeCallRef.current;
        if (
          current &&
          payload?.call_id === current.id &&
          current.call_scope === "direct"
        ) {
          showToast("Call was declined.", "info");
          resetCallState();
        }
      } else if (eventType === "call.cancelled") {
        setIncomingCall((prev) => {
          if (prev?.call_id === payload?.call_id) {
            setCallPhase("idle");
            showToast("Caller cancelled the call.", "info");
            return null;
          }
          return prev;
        });
      } else if (eventType === "call.ended") {
        const current = activeCallRef.current;
        if (current && payload?.call_id === current.id) {
          showToast("Call ended.", "info");
          resetCallState();
        }
        setIncomingCall((prev) => {
          if (prev?.call_id === payload?.call_id) {
            setCallPhase("idle");
            return null;
          }
          return prev;
        });
      }
    });
  }, [isAuthenticated, subscribePresenceEvents, rtc, resetCallState, showToast]);

  // Connect session-scoped signaling WebSocket (/ws/calls/<call_id>/)
  const activeCallId = activeCall?.id || null;
  useEffect(() => {
    if (!isAuthenticated || !activeCallId) return undefined;

    const socket = createManagedSocket({
      path: `/ws/calls/${activeCallId}/`,
      onEvent: (frame) => {
        const eventType = frame?.event || frame?.type;
        const payload = frame?.data || frame;
        const myId = userRef.current?.id;

        if (eventType === "call.offer" && payload?.sender_id !== myId) {
          void rtc.handleRemoteOffer(payload.sender_id, payload.sdp).catch(() => {});
        } else if (eventType === "call.answer" && payload?.sender_id !== myId) {
          void rtc.handleRemoteAnswer(payload.sender_id, payload.sdp).catch(() => {});
        } else if (eventType === "call.ice_candidate" && payload?.sender_id !== myId) {
          void rtc
            .handleRemoteIceCandidate(payload.sender_id, payload.candidate)
            .catch(() => {});
        } else if (eventType === "call.media_state" && payload?.user_id !== myId) {
          setPeerMediaStates((prev) => ({
            ...prev,
            [payload.user_id]: {
              ...(prev[payload.user_id] || {}),
              is_muted: Boolean(payload.is_muted),
              is_camera_on: Boolean(payload.is_camera_on),
            },
          }));
        } else if (eventType === "call.screen_share" && payload?.user_id !== myId) {
          setPeerMediaStates((prev) => ({
            ...prev,
            [payload.user_id]: {
              ...(prev[payload.user_id] || {}),
              is_screen_sharing: Boolean(payload.is_screen_sharing),
            },
          }));
        } else if (
          eventType === "call.participant_joined" &&
          payload?.user_id &&
          payload.user_id !== myId
        ) {
          setCallPhase("active");
          void rtc.createAndSendOffer(payload.user_id).catch(() => {});
          void getCallDetail(activeCallId)
            .then((fresh) => setActiveCall(fresh))
            .catch(() => {});
        } else if (
          eventType === "call.peer_ready" &&
          payload?.user_id &&
          payload.user_id !== myId &&
          activeCallRef.current?.initiator?.id === myId
        ) {
          setCallPhase("active");
          void rtc.createAndSendOffer(payload.user_id).catch(() => {});
        } else if (
          eventType === "call.participant_left" &&
          payload?.user_id &&
          payload.user_id !== myId
        ) {
          rtc.removePeer(payload.user_id);
          if (payload.call_status === "ended") {
            showToast("Group call ended.", "info");
            resetCallState();
          } else {
            void getCallDetail(activeCallId)
              .then((fresh) => setActiveCall(fresh))
              .catch(() => {});
          }
        } else if (eventType === "call.accepted") {
          setCallPhase("active");
        } else if (eventType === "call.ended" || eventType === "call.rejected") {
          showToast(
            eventType === "call.rejected" ? "Call was declined." : "Call ended.",
            "info",
          );
          resetCallState();
        }
      },
    });

    callSocketRef.current = socket;
    void socket.connect();

    return () => {
      socket.disconnect();
      if (callSocketRef.current === socket) {
        callSocketRef.current = null;
      }
    };
  }, [isAuthenticated, activeCallId, rtc, resetCallState, showToast]);

  const startOutgoingCall = useCallback(
    async ({ conversationId, callType = "voice" }) => {
      if (callPhaseRef.current !== "idle") {
        showToast("Finish your current call before starting a new one.", "error");
        return null;
      }

      try {
        const iceCfg = await getIceServersConfig().catch(() => null);
        if (iceCfg) rtc.setIceConfig(iceCfg);

        await rtc.acquireLocalMedia({ video: callType === "video" });
        const session = await initiateCallRest({ conversationId, callType });

        if (session.connection?.webrtc) {
          rtc.setIceConfig(session.connection.webrtc);
        }

        if (session.end_reason === "recipient_busy" || session.status === "ended") {
          rtc.cleanupMediaAndPeers();
          showToast("Recipient is currently busy on another call.", "info");
          return null;
        }

        setActiveCall(session);
        setElapsedSeconds(0);
        setCallPhase(session.call_scope === "group" ? "active" : "outgoing");
        return session;
      } catch (err) {
        rtc.cleanupMediaAndPeers();
        showToast(
          err?.message || "Could not start call. Check microphone/camera permissions.",
          "error",
        );
        return null;
      }
    },
    [rtc, showToast],
  );

  const acceptIncomingCall = useCallback(async () => {
    const pending = incomingCall;
    if (!pending?.call_id) return;

    try {
      const iceCfg = await getIceServersConfig().catch(() => null);
      if (iceCfg) rtc.setIceConfig(iceCfg);

      await rtc.acquireLocalMedia({ video: pending.call_type === "video" });
      const session = await acceptCallRest(pending.call_id);
      if (session.connection?.webrtc) {
        rtc.setIceConfig(session.connection.webrtc);
      }

      setIncomingCall(null);
      setActiveCall(session);
      setElapsedSeconds(0);
      setCallPhase("active");
    } catch (err) {
      rtc.cleanupMediaAndPeers();
      setIncomingCall(null);
      setCallPhase("idle");
      showToast(err?.message || "Could not accept call.", "error");
    }
  }, [incomingCall, rtc, showToast]);

  const declineIncomingCall = useCallback(async () => {
    const pending = incomingCall;
    setIncomingCall(null);
    setCallPhase("idle");
    if (pending?.call_id) {
      await rejectCallRest(pending.call_id).catch(() => {});
    }
  }, [incomingCall]);

  const joinExistingGroupCall = useCallback(
    async (callId, callType = "voice") => {
      if (callPhaseRef.current !== "idle") {
        showToast("You are already in a call.", "error");
        return;
      }
      try {
        const iceCfg = await getIceServersConfig().catch(() => null);
        if (iceCfg) rtc.setIceConfig(iceCfg);

        await rtc.acquireLocalMedia({ video: callType === "video" });
        const session = await joinGroupCallRest(callId);
        if (session.connection?.webrtc) {
          rtc.setIceConfig(session.connection.webrtc);
        }
        setActiveCall(session);
        setElapsedSeconds(0);
        setCallPhase("active");
      } catch (err) {
        rtc.cleanupMediaAndPeers();
        showToast(err?.message || "Could not join group call.", "error");
      }
    },
    [rtc, showToast],
  );

  const hangUpCall = useCallback(async () => {
    const current = activeCallRef.current;
    const phase = callPhaseRef.current;
    resetCallState();

    if (!current?.id) return;
    if (phase === "outgoing" && current.call_scope === "direct") {
      await cancelCallRest(current.id).catch(() => {});
    } else if (current.call_scope === "group") {
      await leaveGroupCallRest(current.id).catch(() => {});
    } else {
      await endCallRest(current.id).catch(() => {});
    }
  }, [resetCallState]);

  const endGroupCallForEveryone = useCallback(async () => {
    const current = activeCallRef.current;
    resetCallState();
    if (current?.id) {
      await endCallRest(current.id).catch(() => {});
    }
  }, [resetCallState]);

  const value = useMemo(
    () => ({
      callPhase,
      activeCall,
      incomingCall,
      isMinimized,
      setIsMinimized,
      elapsedSeconds,
      peerMediaStates,
      ...rtc,
      startOutgoingCall,
      acceptIncomingCall,
      declineIncomingCall,
      joinExistingGroupCall,
      hangUpCall,
      endGroupCallForEveryone,
    }),
    [
      callPhase,
      activeCall,
      incomingCall,
      isMinimized,
      elapsedSeconds,
      peerMediaStates,
      rtc,
      startOutgoingCall,
      acceptIncomingCall,
      declineIncomingCall,
      joinExistingGroupCall,
      hangUpCall,
      endGroupCallForEveryone,
    ],
  );

  return (
    <CallContext.Provider value={value}>
      {children}
      <IncomingCallModal />
      <ActiveCallOverlay />
    </CallContext.Provider>
  );

}

// eslint-disable-next-line react-refresh/only-export-components
export function useCall() {
  const ctx = useContext(CallContext);
  if (!ctx) throw new Error("useCall must be used inside <CallProvider>");
  return ctx;
}
