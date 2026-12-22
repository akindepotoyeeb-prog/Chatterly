import { useEffect, useRef, useState } from "react";
import { Send, Square, Trash2 } from "lucide-react";
import { useToast } from "../../context/ToastContext.jsx";

const MAX_RECORDING_SECONDS = 300;

function pickSupportedAudioMime() {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") {
    return null;
  }
  const candidates = [
    { mime: "audio/webm;codecs=opus", ext: ".webm" },
    { mime: "audio/webm", ext: ".webm" },
    { mime: "audio/ogg;codecs=opus", ext: ".ogg" },
    { mime: "audio/mp4", ext: ".m4a" },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mime)) {
      return c;
    }
  }
  return { mime: "", ext: ".webm" };
}

function formatTimer(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function VoiceRecorderBar({ onCancel, onSendVoice, disabled }) {
  const { showToast } = useToast();

  const [recording, setRecording] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState(null);
  const [recordedUrl, setRecordedUrl] = useState("");
  const [fileExt, setFileExt] = useState(".webm");
  const [waveform, setWaveform] = useState([]);

  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const audioCtxRef = useRef(null);
  const analyserRef = useRef(null);
  const timerRef = useRef(null);
  const sampleTimerRef = useRef(null);
  const waveformRef = useRef([]);
  const elapsedRef = useRef(0);

  function cleanupAudioHardware() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (sampleTimerRef.current) {
      window.clearInterval(sampleTimerRef.current);
      sampleTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
  }

  useEffect(() => {
    let mounted = true;

    async function startRecording() {
      const supported = pickSupportedAudioMime();
      if (!supported || !navigator.mediaDevices?.getUserMedia) {
        showToast("Voice recording is not supported in this browser.", "error");
        onCancel();
        return;
      }
      setFileExt(supported.ext);

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!mounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        // Setup Web Audio API analyser for live amplitude bars
        try {
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 64;
            source.connect(analyser);
            audioCtxRef.current = ctx;
            analyserRef.current = analyser;
          }
        } catch {
          /* Waveform visual is optional; recording still proceeds */
        }

        const recorder = supported.mime
          ? new MediaRecorder(stream, { mimeType: supported.mime })
          : new MediaRecorder(stream);

        chunksRef.current = [];
        waveformRef.current = [];
        elapsedRef.current = 0;

        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            chunksRef.current.push(event.data);
          }
        };

        recorder.onstop = () => {
          cleanupAudioHardware();
          const mimeType = recorder.mimeType || supported.mime || "audio/webm";
          const blob = new Blob(chunksRef.current, { type: mimeType });
          if (blob.size <= 0) {
            showToast("Recorded voice note was empty.", "error");
            onCancel();
            return;
          }
          setRecordedBlob(blob);
          setRecordedUrl(URL.createObjectURL(blob));
          setWaveform(waveformRef.current.slice(-36));
          setRecording(false);
        };

        recorderRef.current = recorder;
        recorder.start(250);
        setRecording(true);

        timerRef.current = window.setInterval(() => {
          elapsedRef.current += 1;
          setElapsedSeconds(elapsedRef.current);
          if (elapsedRef.current >= MAX_RECORDING_SECONDS) {
            if (recorderRef.current?.state === "recording") {
              recorderRef.current.stop();
            }
          }
        }, 1000);

        sampleTimerRef.current = window.setInterval(() => {
          const analyser = analyserRef.current;
          if (!analyser) return;
          const data = new Uint8Array(analyser.frequencyBinCount);
          analyser.getByteFrequencyData(data);
          const avg =
            data.reduce((sum, v) => sum + v, 0) / Math.max(1, data.length);
          const norm = Math.max(0.12, Math.min(1, Number((avg / 140).toFixed(2))));
          waveformRef.current.push(norm);
          setWaveform(waveformRef.current.slice(-28));
        }, 180);
      } catch {
        showToast(
          "Microphone access was denied or unavailable.",
          "error",
        );
        onCancel();
      }
    }

    void startRecording();

    return () => {
      mounted = false;
      if (recorderRef.current && recorderRef.current.state === "recording") {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      }
      cleanupAudioHardware();
    };
  }, [onCancel, showToast]);

  useEffect(() => {
    return () => {
      if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    };
  }, [recordedUrl]);

  function handleStopRecording() {
    if (recorderRef.current && recorderRef.current.state === "recording") {
      recorderRef.current.stop();
    }
  }

  function handleDiscard() {
    if (recorderRef.current && recorderRef.current.state === "recording") {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    cleanupAudioHardware();
    onCancel();
  }

  function handleSend() {
    if (!recordedBlob || disabled) return;
    const file = new File([recordedBlob], `voice-note${fileExt}`, {
      type: recordedBlob.type || "audio/webm",
    });
    onSendVoice({
      file,
      durationSeconds: Math.max(1, elapsedSeconds),
      waveform: waveformRef.current.slice(0, 48),
    });
  }

  return (
    <div className="voice-recorder-bar" role="region" aria-label="Voice note recorder">
      <button
        type="button"
        className="composer-tool voice-discard-btn"
        onClick={handleDiscard}
        disabled={disabled}
        aria-label="Cancel voice recording"
        title="Discard"
      >
        <Trash2 size={18} />
      </button>

      {recording ? (
        <>
          <div className="voice-rec-live">
            <span className="voice-rec-dot" aria-hidden="true" />
            <strong>{formatTimer(elapsedSeconds)}</strong>
            <div className="voice-rec-wave" aria-hidden="true">
              {(waveform.length > 0 ? waveform : [0.25, 0.4, 0.3]).map((v, i) => (
                <span key={i} style={{ height: `${Math.round(v * 100)}%` }} />
              ))}
            </div>
          </div>

          <button
            type="button"
            className="voice-stop-btn"
            onClick={handleStopRecording}
            aria-label="Stop recording"
            title="Stop & preview"
          >
            <Square size={14} /> Stop
          </button>
        </>
      ) : (
        <>
          <div className="voice-rec-preview">
            <audio src={recordedUrl} controls preload="metadata" />
            <span>{formatTimer(elapsedSeconds)}</span>
          </div>

          <button
            type="button"
            className="composer-send"
            onClick={handleSend}
            disabled={disabled || !recordedBlob}
            aria-label="Send voice note"
          >
            <Send size={17} />
          </button>
        </>
      )}
    </div>
  );
}

