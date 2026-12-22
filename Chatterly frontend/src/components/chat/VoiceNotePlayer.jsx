import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Loader2, Pause, Play } from "lucide-react";
import {
  downloadAuthorizedAttachment,
  fetchAuthorizedAttachmentBlob,
} from "../../services/messageService.js";
import { useToast } from "../../context/ToastContext.jsx";

const DEFAULT_BARS = [
  0.28, 0.45, 0.72, 0.55, 0.85, 0.62, 0.38, 0.9, 0.76, 0.48,
  0.65, 0.82, 0.4, 0.58, 0.92, 0.7, 0.5, 0.35, 0.68, 0.8,
  0.52, 0.64, 0.44, 0.74, 0.56, 0.36, 0.48, 0.3,
];

const SPEEDS = [1, 1.5, 2];

function formatDuration(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

export default function VoiceNotePlayer({ attachment }) {
  const { showToast } = useToast();
  const audioRef = useRef(null);
  const blobUrlRef = useRef("");

  const [audioUrl, setAudioUrl] = useState("");
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(attachment.duration_seconds || 0);
  const [speedIdx, setSpeedIdx] = useState(0);
  const [downloading, setDownloading] = useState(false);

  const bars = useMemo(() => {
    if (Array.isArray(attachment.waveform) && attachment.waveform.length >= 6) {
      return attachment.waveform.slice(0, 36);
    }
    return DEFAULT_BARS;
  }, [attachment.waveform]);

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = "";
      }
    };
  }, []);

  async function ensureAudioLoaded() {
    if (audioUrl) return audioUrl;
    setLoadingAudio(true);
    try {
      const blob = await fetchAuthorizedAttachmentBlob(attachment.id, {
        inline: true,
      });
      const url = URL.createObjectURL(blob);
      blobUrlRef.current = url;
      setAudioUrl(url);
      return url;
    } finally {
      setLoadingAudio(false);
    }
  }

  async function handleTogglePlay() {
    if (loadingAudio) return;
    try {
      const url = await ensureAudioLoaded();
      const el = audioRef.current;
      if (!el) return;

      if (el.src !== url) {
        el.src = url;
      }
      el.playbackRate = SPEEDS[speedIdx];

      if (playing) {
        el.pause();
      } else {
        await el.play();
      }
    } catch (err) {
      showToast(err?.message || "Unable to play voice note.", "error");
    }
  }

  function handleCycleSpeed() {
    const nextIdx = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(nextIdx);
    if (audioRef.current) {
      audioRef.current.playbackRate = SPEEDS[nextIdx];
    }
  }

  function handleSeek(event) {
    const el = audioRef.current;
    if (!el || !duration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.max(
      0,
      Math.min(1, (event.clientX - rect.left) / rect.width),
    );
    el.currentTime = ratio * duration;
    setCurrentTime(el.currentTime);
  }

  async function handleDownload() {
    if (downloading) return;
    setDownloading(true);
    try {
      await downloadAuthorizedAttachment(
        attachment.id,
        attachment.file_name || "voice-note.webm",
      );
    } catch (err) {
      showToast(err?.message || "Could not download voice note.", "error");
    } finally {
      setDownloading(false);
    }
  }

  const progressRatio = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  return (
    <div className="voice-note-player">
      <audio
        ref={audioRef}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
      />

      <button
        type="button"
        className="voice-play-btn"
        onClick={handleTogglePlay}
        disabled={loadingAudio}
        aria-label={playing ? "Pause voice note" : "Play voice note"}
      >
        {loadingAudio ? (
          <Loader2 size={16} className="spin-icon" />
        ) : playing ? (
          <Pause size={16} />
        ) : (
          <Play size={16} />
        )}
      </button>

      <div className="voice-wave-col">
        <div
          className="voice-wave-bars"
          role="slider"
          tabIndex={0}
          aria-label="Voice note progress"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(currentTime)}
          onClick={handleSeek}
        >
          {bars.map((amp, idx) => {
            const active = idx / bars.length <= progressRatio;
            return (
              <span
                key={idx}
                className={`voice-wave-bar ${active ? "is-active" : ""}`}
                style={{ height: `${Math.max(18, Math.round(amp * 100))}%` }}
              />
            );
          })}
        </div>

        <div className="voice-meta-row">
          <span>
            {playing || currentTime > 0
              ? formatDuration(currentTime)
              : formatDuration(duration)}
          </span>
          <button
            type="button"
            className="voice-speed-pill"
            onClick={handleCycleSpeed}
            title="Playback speed"
          >
            {SPEEDS[speedIdx]}x
          </button>
        </div>
      </div>

      <button
        type="button"
        className="voice-dl-btn"
        onClick={handleDownload}
        disabled={downloading}
        aria-label="Download voice note"
        title="Download audio"
      >
        <Download size={14} />
      </button>
    </div>
  );
}

