import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Phone, PhoneOff, Video } from "lucide-react";
import Avatar from "../common/Avatar.jsx";
import { useCall } from "../../context/CallContext.jsx";

export default function IncomingCallModal() {
  const { callPhase, incomingCall, acceptIncomingCall, declineIncomingCall } =
    useCall();

  // Subtle Web Audio API dual-tone ringtone while incoming call rings
  useEffect(() => {
    if (callPhase !== "incoming" || !incomingCall) return undefined;

    let audioCtx = null;
    let intervalId = null;

    const playRingBurst = () => {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!audioCtx) audioCtx = new AudioCtx();
        if (audioCtx.state === "suspended") {
          void audioCtx.resume().catch(() => {});
        }

        const now = audioCtx.currentTime;
        const osc1 = audioCtx.createOscillator();
        const osc2 = audioCtx.createOscillator();
        const gain = audioCtx.createGain();

        osc1.type = "sine";
        osc2.type = "sine";
        osc1.frequency.setValueAtTime(440, now);
        osc2.frequency.setValueAtTime(480, now);

        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.06, now + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.85);

        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(audioCtx.destination);

        osc1.start(now);
        osc2.start(now);
        osc1.stop(now + 0.9);
        osc2.stop(now + 0.9);
      } catch {
        /* Browser autoplay policy may block audio until first gesture */
      }
    };

    playRingBurst();
    intervalId = window.setInterval(playRingBurst, 2600);

    return () => {
      if (intervalId) window.clearInterval(intervalId);
      if (audioCtx) {
        void audioCtx.close().catch(() => {});
      }
    };
  }, [callPhase, incomingCall]);

  if (callPhase !== "incoming" || !incomingCall) return null;

  const caller = incomingCall.caller || {};
  const callerName =
    `${caller.first_name || ""} ${caller.last_name || ""}`.trim() ||
    caller.username ||
    incomingCall.conversation_title ||
    "Incoming caller";

  const isVideo = incomingCall.call_type === "video";
  const isGroup = incomingCall.call_scope === "group";

  return createPortal(
    <div
      className="incoming-call-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Incoming ${incomingCall.call_type} call from ${callerName}`}
    >
      <div className="incoming-call-card">
        <span className="incoming-call-badge">
          {isVideo ? <Video size={14} /> : <Phone size={14} />}
          <span>
            Incoming {isGroup ? "group " : ""}
            {isVideo ? "video" : "voice"} call
          </span>
        </span>

        <div className="incoming-call-avatar-ring">
          <Avatar
            name={callerName}
            src={caller.profile_picture || null}
            size="xl"
          />
        </div>

        <h2>{callerName}</h2>
        {isGroup && incomingCall.conversation_title && (
          <p className="incoming-call-sub">{incomingCall.conversation_title}</p>
        )}

        <div className="incoming-call-actions">
          <button
            type="button"
            className="call-circle-btn is-decline"
            onClick={() => void declineIncomingCall()}
            aria-label="Decline call"
          >
            <PhoneOff size={22} />
            <span>Decline</span>
          </button>

          <button
            type="button"
            className="call-circle-btn is-accept"
            onClick={() => void acceptIncomingCall()}
            aria-label="Accept call"
          >
            {isVideo ? <Video size={22} /> : <Phone size={22} />}
            <span>Accept</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
