import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  PhoneOff,
  RefreshCw,
  SlidersHorizontal,
  Users,
  Video,
  VideoOff,
  Wifi,
} from "lucide-react";
import Avatar from "../common/Avatar.jsx";
import { useAuth } from "../../context/AuthContext.jsx";
import { useCall } from "../../context/CallContext.jsx";
import { useToast } from "../../context/ToastContext.jsx";

function formatCallDuration(totalSec) {
  const s = Math.max(0, Number(totalSec) || 0);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function StreamMediaView({ stream, muted = false, mirror = false, audioOutputId = "" }) {
  const videoRef = useRef(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.srcObject = stream || null;
    el.play().catch(() => {})
    if (
      audioOutputId &&
      !muted &&
      typeof el.setSinkId === "function"
    ) {
      void el.setSinkId(audioOutputId).catch(() => {});
    }
  }, [stream, muted, audioOutputId]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted={muted}
      className={mirror ? "call-video-mirror" : undefined}
    />
  );
}

export default function ActiveCallOverlay() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const {
    callPhase,
    activeCall,
    isMinimized,
    setIsMinimized,
    elapsedSeconds,
    peerMediaStates,
    localStream,
    screenStream,
    remoteStreams,
    isMuted,
    isCameraOn,
    isScreenSharing,
    localSpeaking,
    connectionQuality,
    devices,
    selectedAudioInput,
    selectedVideoInput,
    selectedAudioOutput,
    setSelectedAudioOutput,
    toggleMute,
    toggleCamera,
    switchMediaDevice,
    startScreenShare,
    stopScreenShare,
    hangUpCall,
    endGroupCallForEveryone,
  } = useCall();

  const [devicePanelOpen, setDevicePanelOpen] = useState(false);

  const isVisible =
    Boolean(activeCall) &&
    (callPhase === "outgoing" ||
      callPhase === "connecting" ||
      callPhase === "active");

  const isGroup = activeCall?.call_scope === "group";
  const isVideoCall = activeCall?.call_type === "video";

  const remoteEntries = useMemo(
    () => Object.entries(remoteStreams || {}),
    [remoteStreams],
  );

  const otherParticipants = useMemo(() => {
    if (!activeCall?.participants) return [];
    return activeCall.participants.filter((p) => p.user?.id !== user?.id);
  }, [activeCall, user?.id]);

  if (!isVisible) return null;

  const primaryOther = otherParticipants[0]?.user || null;
  const displayTitle =
    activeCall.conversation_title ||
    primaryOther?.displayName ||
    "Chatterly Call";

  const supportsScreenShare =
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getDisplayMedia === "function";
  const supportsAudioOutput =
    typeof HTMLMediaElement !== "undefined" &&
    typeof HTMLMediaElement.prototype?.setSinkId === "function" &&
    devices.audioOutputs.length > 0;

  async function handleToggleScreenShare() {
    try {
      if (isScreenSharing) {
        await stopScreenShare();
      } else {
        await startScreenShare();
      }
    } catch (err) {
      showToast(
        err?.message || "Screen sharing was cancelled or unavailable.",
        "info",
      );
    }
  }

  async function handleCycleCamera() {
    if (devices.videoInputs.length < 2) return;
    const idx = devices.videoInputs.findIndex(
      (d) => d.deviceId === selectedVideoInput,
    );
    const next = devices.videoInputs[(idx + 1) % devices.videoInputs.length];
    if (next?.deviceId) {
      await switchMediaDevice({ videoDeviceId: next.deviceId }).catch(() => {});
    }
  }

  // Minimized floating Picture-in-Picture pill so users can still chat
  if (isMinimized) {
    return createPortal(
      <div className="call-pip-bar" role="region" aria-label="Active call bar">
        <div className="call-pip-info" onClick={() => setIsMinimized(false)}>
          <span className="call-live-dot" />
          <div>
            <strong>{displayTitle}</strong>
            <small>
              {callPhase === "outgoing"
                ? "Ringing…"
                : formatCallDuration(elapsedSeconds)}
            </small>
          </div>
        </div>

        <div className="call-pip-actions">
          <button
            type="button"
            className={`call-mini-btn ${isMuted ? "is-off" : ""}`}
            onClick={toggleMute}
            aria-label={isMuted ? "Unmute" : "Mute"}
          >
            {isMuted ? <MicOff size={15} /> : <Mic size={15} />}
          </button>
          <button
            type="button"
            className="call-mini-btn"
            onClick={() => setIsMinimized(false)}
            aria-label="Expand call"
          >
            <Maximize2 size={15} />
          </button>
          <button
            type="button"
            className="call-mini-btn is-end"
            onClick={() => void hangUpCall()}
            aria-label="End call"
          >
            <PhoneOff size={15} />
          </button>
        </div>
      </div>,
      document.body,
    );
  }

  const firstRemoteStream = remoteEntries[0]?.[1] || null;
  const firstRemoteUserId = remoteEntries[0]?.[0] || primaryOther?.id;
  const firstRemoteMediaState = firstRemoteUserId
    ? peerMediaStates[firstRemoteUserId] || {}
    : {};
  const hasActiveRemoteVideo =
    Boolean(firstRemoteStream?.getVideoTracks()?.length) &&
    firstRemoteMediaState.is_camera_on !== false;

  const isGroupHost =
    isGroup && activeCall.initiator?.id === user?.id;

  return createPortal(
    <div
      className="active-call-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={displayTitle}
    >
      <div className="active-call-shell">
        {/* Top Header */}
        <header className="active-call-header">
          <div className="active-call-status-pill">
            <Wifi size={14} />
            <span>
              {callPhase === "outgoing"
                ? "Calling…"
                : connectionQuality === "good"
                  ? "Connected"
                  : connectionQuality === "poor"
                    ? "Reconnecting…"
                    : "Connecting…"}
            </span>
            {callPhase === "active" && (
              <strong> · {formatCallDuration(elapsedSeconds)}</strong>
            )}
          </div>

          <div className="active-call-header-right">
            {isGroup && (
              <span className="active-call-count-pill">
                <Users size={13} /> {activeCall.participants?.length || 1}
              </span>
            )}
            <button
              type="button"
              className="status-viewer-icon-btn"
              onClick={() => setDevicePanelOpen((prev) => !prev)}
              aria-label="Audio & video devices"
              title="Device settings"
            >
              <SlidersHorizontal size={17} />
            </button>
            <button
              type="button"
              className="status-viewer-icon-btn"
              onClick={() => setIsMinimized(true)}
              aria-label="Minimize call"
              title="Minimize to chat"
            >
              <Minimize2 size={17} />
            </button>
          </div>
        </header>

        {/* Device Selection Drawer */}
        {devicePanelOpen && (
          <div className="call-device-popover">
            {devices.audioInputs.length > 0 && (
              <label>
                Microphone
                <select
                  value={selectedAudioInput}
                  onChange={(e) =>
                    void switchMediaDevice({ audioDeviceId: e.target.value })
                  }
                >
                  {devices.audioInputs.map((d, idx) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Microphone ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {devices.videoInputs.length > 0 && (
              <label>
                Camera
                <select
                  value={selectedVideoInput}
                  onChange={(e) =>
                    void switchMediaDevice({ videoDeviceId: e.target.value })
                  }
                >
                  {devices.videoInputs.map((d, idx) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Camera ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {supportsAudioOutput && (
              <label>
                Speaker / Output
                <select
                  value={selectedAudioOutput}
                  onChange={(e) => setSelectedAudioOutput(e.target.value)}
                >
                  {devices.audioOutputs.map((d, idx) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Speaker ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}

        {/* Main Call Stage */}
        <div className="active-call-stage">
          {isGroup ? (
            /* Group Voice & Video Participant Grid */
            <div className="group-call-grid">
              {/* Self Tile */}
              <div
                className={`group-call-tile ${localSpeaking ? "is-speaking" : ""}`}
              >
                {isScreenSharing && screenStream ? (
                  <div className="group-tile-video-wrap">
                    <StreamMediaView stream={screenStream} muted />
                  </div>
                ) : isCameraOn && localStream ? (
                  <div className="group-tile-video-wrap">
                    <StreamMediaView stream={localStream} muted mirror />
                  </div>
                ) : (
                  <Avatar
                    name={user?.username || "You"}
                    src={user?.profile_picture || null}
                    size="lg"
                  />
                )}

                <div className="group-tile-label">
                  <span>
                    You {isScreenSharing ? "(Sharing screen)" : ""}
                  </span>
                  {isMuted && <MicOff size={13} />}
                </div>
              </div>

              {/* Remote Group Participants */}
              {otherParticipants.map((p) => {
                const uid = p.user?.id;
                const rStream = uid ? remoteStreams[uid] : null;
                const pMedia = uid ? peerMediaStates[uid] || {} : {};
                const pCameraOn =
                  Boolean(rStream?.getVideoTracks()?.length) &&
                  pMedia.is_camera_on !== false;
                const pMuted = pMedia.is_muted ?? p.is_muted;

                return (
                  <div className="group-call-tile" key={uid || p.user?.username}>
                    {rStream && (
                      <div className={pCameraOn ? "group-tile-video-wrap" : "sr-only"}>
                        <StreamMediaView
                          stream={rStream}
                          audioOutputId={selectedAudioOutput}
                        />
                      </div>
                    )}
                    {!pCameraOn && (
                      <Avatar
                        name={p.user?.displayName || "Participant"}
                        src={p.user?.profile_picture || null}
                        size="lg"
                      />
                    )}

                    <div className="group-tile-label">
                      <span>
                        {p.user?.displayName || "Participant"}
                        {p.status !== "joined" ? ` (${p.status})` : ""}
                      </span>
                      {pMuted && <MicOff size={13} />}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : isVideoCall || isScreenSharing || hasActiveRemoteVideo ? (
            /* 1-to-1 Video / Screen Share Stage */
            <div className="direct-video-stage">
              {firstRemoteStream && (
                <div className={hasActiveRemoteVideo ? "remote-video-full" : "sr-only"}>
                  <StreamMediaView
                    stream={firstRemoteStream}
                    audioOutputId={selectedAudioOutput}
                  />
                </div>
              )}

              {!hasActiveRemoteVideo && (
                <div className="voice-call-center">
                  <Avatar
                    name={displayTitle}
                    src={primaryOther?.profile_picture || null}
                    size="xl"
                  />
                  <h2>{displayTitle}</h2>
                  <p className="muted">
                    {callPhase === "outgoing"
                      ? "Ringing…"
                      : "Camera is off"}
                  </p>
                </div>
              )}

              {/* Local PiP Camera / Screen Preview */}
              {(isScreenSharing && screenStream) || (isCameraOn && localStream) ? (
                <div className="local-pip-video">
                  <StreamMediaView
                    stream={isScreenSharing && screenStream ? screenStream : localStream}
                    muted
                    mirror={!isScreenSharing}
                  />
                </div>
              ) : null}
            </div>
          ) : (
            /* 1-to-1 Voice Call Stage */
            <div className="voice-call-center">
              {firstRemoteStream && (
                <div className="sr-only">
                  <StreamMediaView
                    stream={firstRemoteStream}
                    audioOutputId={selectedAudioOutput}
                  />
                </div>
              )}

              <div
                className={`voice-call-avatar-wrap ${localSpeaking ? "is-speaking" : ""}`}
              >
                <Avatar
                  name={displayTitle}
                  src={primaryOther?.profile_picture || null}
                  size="xl"
                />
              </div>

              <h2>{displayTitle}</h2>
              <p className="muted">
                {callPhase === "outgoing"
                  ? "Ringing…"
                  : formatCallDuration(elapsedSeconds)}
              </p>
            </div>
          )}
        </div>

        {/* Bottom Call Controls Dock */}
        <footer className="active-call-controls">
          <button
            type="button"
            className={`call-ctrl-btn ${isMuted ? "is-active-off" : ""}`}
            onClick={toggleMute}
            aria-label={isMuted ? "Unmute microphone" : "Mute microphone"}
            title={isMuted ? "Unmute" : "Mute"}
          >
            {isMuted ? <MicOff size={20} /> : <Mic size={20} />}
            <span>{isMuted ? "Unmute" : "Mute"}</span>
          </button>

          <button
            type="button"
            className={`call-ctrl-btn ${!isCameraOn ? "is-active-off" : ""}`}
            onClick={() =>
              void toggleCamera().catch(() =>
                showToast("Camera unavailable.", "error"),
              )
            }
            aria-label={isCameraOn ? "Turn camera off" : "Turn camera on"}
            title={isCameraOn ? "Camera off" : "Camera on"}
          >
            {isCameraOn ? <Video size={20} /> : <VideoOff size={20} />}
            <span>{isCameraOn ? "Stop video" : "Video"}</span>
          </button>

          {isCameraOn && devices.videoInputs.length > 1 && (
            <button
              type="button"
              className="call-ctrl-btn"
              onClick={() => void handleCycleCamera()}
              aria-label="Switch camera"
              title="Switch camera"
            >
              <RefreshCw size={20} />
              <span>Flip</span>
            </button>
          )}

          {supportsScreenShare && callPhase === "active" && (
            <button
              type="button"
              className={`call-ctrl-btn ${isScreenSharing ? "is-sharing" : ""}`}
              onClick={() => void handleToggleScreenShare()}
              aria-label={isScreenSharing ? "Stop sharing screen" : "Share screen"}
              title={isScreenSharing ? "Stop sharing" : "Share screen"}
            >
              {isScreenSharing ? <MonitorOff size={20} /> : <MonitorUp size={20} />}
              <span>{isScreenSharing ? "Stop share" : "Share"}</span>
            </button>
          )}

          <button
            type="button"
            className="call-ctrl-btn is-hangup"
            onClick={() => void hangUpCall()}
            aria-label={isGroup ? "Leave call" : "End call"}
          >
            <PhoneOff size={20} />
            <span>{isGroup ? "Leave" : "End"}</span>
          </button>

          {isGroupHost && (
            <button
              type="button"
              className="call-ctrl-btn is-hangup"
              onClick={() => void endGroupCallForEveryone()}
              aria-label="End call for everyone"
              title="End call for all participants"
            >
              <PhoneOff size={20} />
              <span>End all</span>
            </button>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  );
}
