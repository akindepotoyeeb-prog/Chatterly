import { useEffect, useState } from "react";
import { PhoneCall, Video } from "lucide-react";
import { useCall } from "../../context/CallContext.jsx";
import { getActiveCalls } from "../../services/callService.js";

export default function ActiveGroupCallBanner({ conversation }) {
  const { callPhase, activeCall, joinExistingGroupCall } = useCall();
  const [liveCall, setLiveCall] = useState(null);

  const isGroup = conversation?.type === "group";
  const convId = isGroup ? conversation?.id : null;

  useEffect(() => {
    if (!convId) return undefined;

    let cancelled = false;
    const fetchLive = () => {
      getActiveCalls({ conversationId: convId })
        .then((res) => {
          if (!cancelled) {
            setLiveCall(res.results?.[0] || null);
          }
        })
        .catch(() => {});
    };

    fetchLive();
    const timer = window.setInterval(fetchLive, 12000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [convId]);

  const bannerCall = convId ? liveCall : null;
  if (!isGroup || !bannerCall || activeCall?.id === bannerCall.id) return null;

  const isVideo = bannerCall.call_type === "video";
  const joinedCount = (bannerCall.participants || []).filter(
    (p) => p.status === "joined",
  ).length;

  return (
    <div className="group-live-call-banner">
      <div className="group-live-call-info">
        {isVideo ? <Video size={16} /> : <PhoneCall size={16} />}
        <span>
          Active group {isVideo ? "video" : "voice"} call · {joinedCount} in call
        </span>
      </div>

      <button
        type="button"
        className="primary-action"
        style={{ padding: "6px 12px" }}
        disabled={callPhase !== "idle"}
        onClick={() => void joinExistingGroupCall(bannerCall.id, bannerCall.call_type)}
      >
        Join call
      </button>
    </div>
  );
}
