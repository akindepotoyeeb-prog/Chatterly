import { useCallback, useEffect, useRef, useState } from "react";

const FALLBACK_ICE_SERVERS = [
  { urls: ["stun:https://google.com", "stun:https://google.com"] },
];


export function useWebRTCCall({ onSendSignal, onMediaStateBroadcast, onScreenShareBroadcast }) {
  const [localStream, setLocalStream] = useState(null);
  const [screenStream, setScreenStream] = useState(null);
  const [remoteStreams, setRemoteStreams] = useState({}); // { [userId]: MediaStream }
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [localSpeaking, setLocalSpeaking] = useState(false);
  const [connectionQuality, setConnectionQuality] = useState("connecting"); // connecting | good | poor | disconnected

  const [devices, setDevices] = useState({
    audioInputs: [],
    videoInputs: [],
    audioOutputs: [],
  });
  const [selectedAudioInput, setSelectedAudioInput] = useState("");
  const [selectedVideoInput, setSelectedVideoInput] = useState("");
  const [selectedAudioOutput, setSelectedAudioOutput] = useState("");

  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const peersRef = useRef(new Map()); // Map<number, RTCPeerConnection>
  const pendingIceRef = useRef(new Map()); // Map<number, RTCIceCandidateInit[]>
  const iceConfigRef = useRef({ iceServers: FALLBACK_ICE_SERVERS });
  const audioCtxRef = useRef(null);
  const speakingTimerRef = useRef(null);

  const onSendSignalRef = useRef(onSendSignal);
  const onMediaStateRef = useRef(onMediaStateBroadcast);
  const onScreenShareRef = useRef(onScreenShareBroadcast);

  useEffect(() => {
    onSendSignalRef.current = onSendSignal;
    onMediaStateRef.current = onMediaStateBroadcast;
    onScreenShareRef.current = onScreenShareBroadcast;
  }, [onSendSignal, onMediaStateBroadcast, onScreenShareBroadcast]);

  const setIceConfig = useCallback((webrtcConfig) => {
    if (webrtcConfig?.iceServers?.length > 0) {
      const sanitized = webrtcConfig.iceServers.map((srv) => {
        const urls = Array.isArray(srv.urls) ? srv.urls : [srv.urls];
        return {
          ...srv,
          urls: urls.map((u) =>
            String(u || "").includes("https://google.com")
              ? "stun:https://google.com"
              : u,
          ),
        };
      });
      iceConfigRef.current = {
        iceServers: sanitized,
        iceTransportPolicy: webrtcConfig.iceTransportPolicy || "all",
      };
    } else {
      iceConfigRef.current = { iceServers: FALLBACK_ICE_SERVERS };
    }
  }, []);


  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setDevices({
        audioInputs: list.filter((d) => d.kind === "audioinput"),
        videoInputs: list.filter((d) => d.kind === "videoinput"),
        audioOutputs: list.filter((d) => d.kind === "audiooutput"),
      });
    } catch {
      /* ignore device enumeration restrictions */
    }
  }, []);

  const startSpeakingMonitor = useCallback((stream) => {
    if (speakingTimerRef.current) {
      window.clearInterval(speakingTimerRef.current);
      speakingTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }

    const audioTracks = stream?.getAudioTracks() || [];
    if (audioTracks.length === 0) return;

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      audioCtxRef.current = ctx;

      const buffer = new Uint8Array(analyser.frequencyBinCount);
      speakingTimerRef.current = window.setInterval(() => {
        const track = localStreamRef.current?.getAudioTracks()?.[0];
        if (!track || !track.enabled) {
          setLocalSpeaking(false);
          return;
        }
        analyser.getByteFrequencyData(buffer);
        const avg = buffer.reduce((s, v) => s + v, 0) / Math.max(1, buffer.length);
        setLocalSpeaking(avg > 22);
      }, 220);
    } catch {
      /* optional speaking indicator */
    }
  }, []);

  const acquireLocalMedia = useCallback(
    async ({ video = false, audioDeviceId = "", videoDeviceId = "" } = {}) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Audio/video calling is not supported in this browser.");
      }

      const audioConstraints = audioDeviceId
        ? { deviceId: { exact: audioDeviceId }, echoCancellation: true, noiseSuppression: true }
        : { echoCancellation: true, noiseSuppression: true };

      const videoConstraints = video
        ? videoDeviceId
          ? { deviceId: { exact: videoDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }
        : false;

      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video: videoConstraints,
        });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: audioConstraints,
            video: false,
          });
        } catch {
          stream = new MediaStream();
        }
      }


      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
      }

      localStreamRef.current = stream;
      setLocalStream(stream);
      const hasVideo = stream.getVideoTracks().length > 0;
      setIsCameraOn(hasVideo);
      setIsMuted(false);

      const activeAudio = stream.getAudioTracks()[0]?.getSettings()?.deviceId;
      const activeVideo = stream.getVideoTracks()[0]?.getSettings()?.deviceId;
      if (activeAudio) setSelectedAudioInput(activeAudio);
      if (activeVideo) setSelectedVideoInput(activeVideo);

      startSpeakingMonitor(stream);
      void refreshDevices();
      return stream;
    },
    [refreshDevices, startSpeakingMonitor],
  );

  const removePeer = useCallback((peerUserId) => {
    const uid = Number(peerUserId);
    const pc = peersRef.current.get(uid);
    if (pc) {
      try {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        pc.oniceconnectionstatechange = null;
        pc.close();
      } catch {
        /* ignore */
      }
      peersRef.current.delete(uid);
    }
    pendingIceRef.current.delete(uid);
    setRemoteStreams((prev) => {
      if (!prev[uid]) return prev;
      const next = { ...prev };
      delete next[uid];
      return next;
    });
  }, []);

  const getOrCreatePeerConnection = useCallback(
    (peerUserId) => {
      const uid = Number(peerUserId);
      const existing = peersRef.current.get(uid);
      if (existing && existing.signalingState !== "closed") {
        return existing;
      }

      const pc = new RTCPeerConnection(iceConfigRef.current);
      peersRef.current.set(uid, pc);

      const activeLocal = localStreamRef.current;
      if (activeLocal) {
        activeLocal.getTracks().forEach((track) => {
          pc.addTrack(track, activeLocal);
        });
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          onSendSignalRef.current?.({
            action: "call.ice_candidate",
            target_user_id: uid,
            candidate: event.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (event) => {
        const [stream] = event.streams;
        if (stream) {
          setRemoteStreams((prev) => ({
            ...prev,
            [uid]: stream,
          }));
        } else if (event.track) {
          setRemoteStreams((prev) => {
            const current = prev[uid] || new MediaStream();
            current.addTrack(event.track);
            return { ...prev, [uid]: current };
          });
        }
      };

      const syncConnectionHealth = () => {
        const state = pc.connectionState || pc.iceConnectionState;
        if (state === "connected" || state === "completed") {
          setConnectionQuality("good");
        } else if (state === "connecting" || state === "new" || state === "checking") {
          setConnectionQuality("connecting");
        } else if (state === "disconnected") {
          setConnectionQuality("poor");
          if (typeof pc.restartIce === "function") {
            pc.restartIce();
          }
        } else if (state === "failed" || state === "closed") {
          setConnectionQuality("disconnected");
        }
      };

      pc.onconnectionstatechange = syncConnectionHealth;
      pc.oniceconnectionstatechange = syncConnectionHealth;

      return pc;
    },
    [],
  );

  const createAndSendOffer = useCallback(
    async (peerUserId) => {
      const uid = Number(peerUserId);
      const pc = getOrCreatePeerConnection(uid);
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
      });
      await pc.setLocalDescription(offer);
      onSendSignalRef.current?.({
        action: "call.offer",
        target_user_id: uid,
        sdp: {
          type: pc.localDescription.type,
          sdp: pc.localDescription.sdp,
        },
      });
    },
    [getOrCreatePeerConnection],
  );

  const handleRemoteOffer = useCallback(
    async (senderUserId, sdp) => {
      const uid = Number(senderUserId);
      const pc = getOrCreatePeerConnection(uid);
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));

      const queued = pendingIceRef.current.get(uid) || [];
      pendingIceRef.current.delete(uid);
      for (const cand of queued) {
        await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      }

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      onSendSignalRef.current?.({
        action: "call.answer",
        target_user_id: uid,
        sdp: {
          type: pc.localDescription.type,
          sdp: pc.localDescription.sdp,
        },
      });
    },
    [getOrCreatePeerConnection],
  );

  const handleRemoteAnswer = useCallback(async (senderUserId, sdp) => {
    const uid = Number(senderUserId);
    const pc = peersRef.current.get(uid);
    if (!pc) return;
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));

    const queued = pendingIceRef.current.get(uid) || [];
    pendingIceRef.current.delete(uid);
    for (const cand of queued) {
      await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
    }
  }, []);

  const handleRemoteIceCandidate = useCallback(async (senderUserId, candidate) => {
    const uid = Number(senderUserId);
    const pc = peersRef.current.get(uid);
    if (!pc || !pc.remoteDescription) {
      const list = pendingIceRef.current.get(uid) || [];
      list.push(candidate);
      pendingIceRef.current.set(uid, list);
      return;
    }
    await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
  }, []);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !isMuted;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
    onMediaStateRef.current?.({ is_muted: nextMuted, is_camera_on: isCameraOn });
  }, [isMuted, isCameraOn]);

  const toggleCamera = useCallback(async () => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextCamera = !isCameraOn;
    const existingVideoTracks = stream.getVideoTracks();

    if (existingVideoTracks.length > 0) {
      existingVideoTracks.forEach((t) => {
        t.enabled = nextCamera;
      });
      setIsCameraOn(nextCamera);
      onMediaStateRef.current?.({ is_muted: isMuted, is_camera_on: nextCamera });
      return;
    }

    if (nextCamera) {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      const newTrack = camStream.getVideoTracks()[0];
      if (newTrack) {
        stream.addTrack(newTrack);
        setLocalStream(new MediaStream(stream.getTracks()));
        setIsCameraOn(true);
        for (const [peerId, pc] of peersRef.current.entries()) {
          pc.addTrack(newTrack, stream);
          await createAndSendOffer(peerId);
        }
        onMediaStateRef.current?.({ is_muted: isMuted, is_camera_on: true });
      }
    }
  }, [isCameraOn, isMuted, createAndSendOffer]);

  const switchMediaDevice = useCallback(
    async ({ audioDeviceId, videoDeviceId }) => {
      const stream = localStreamRef.current;
      if (!stream) return;

      if (audioDeviceId) {
        const audioRes = await navigator.mediaDevices.getUserMedia({
          audio: { deviceId: { exact: audioDeviceId }, echoCancellation: true },
        });
        const newAudio = audioRes.getAudioTracks()[0];
        if (newAudio) {
          newAudio.enabled = !isMuted;
          stream.getAudioTracks().forEach((old) => {
            stream.removeTrack(old);
            old.stop();
          });
          stream.addTrack(newAudio);
          for (const pc of peersRef.current.values()) {
            const sender = pc.getSenders().find((s) => s.track?.kind === "audio");
            if (sender) await sender.replaceTrack(newAudio);
          }
          setSelectedAudioInput(audioDeviceId);
          startSpeakingMonitor(stream);
        }
      }

      if (videoDeviceId) {
        const videoRes = await navigator.mediaDevices.getUserMedia({
          video: { deviceId: { exact: videoDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        const newVideo = videoRes.getVideoTracks()[0];
        if (newVideo) {
          newVideo.enabled = isCameraOn;
          stream.getVideoTracks().forEach((old) => {
            stream.removeTrack(old);
            old.stop();
          });
          stream.addTrack(newVideo);
          setLocalStream(new MediaStream(stream.getTracks()));
          for (const pc of peersRef.current.values()) {
            const sender = pc.getSenders().find((s) => s.track?.kind === "video");
            if (sender) await sender.replaceTrack(newVideo);
          }
          setSelectedVideoInput(videoDeviceId);
        }
      }
    },
    [isMuted, isCameraOn, startSpeakingMonitor],
  );

  const stopScreenShare = useCallback(async () => {
    const activeScreen = screenStreamRef.current;
    if (activeScreen) {
      activeScreen.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    setScreenStream(null);
    setIsScreenSharing(false);

    const camTrack = localStreamRef.current?.getVideoTracks()?.[0] || null;
    for (const pc of peersRef.current.values()) {
      const sender = pc.getSenders().find((s) => s.track?.kind === "video");
      if (sender) {
        await sender.replaceTrack(camTrack).catch(() => {});
      }
    }
    onScreenShareRef.current?.(false);
  }, []);

  const startScreenShare = useCallback(async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error("Screen sharing is not supported in this browser.");
    }
    const displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: false,
    });
    const screenTrack = displayStream.getVideoTracks()[0];
    if (!screenTrack) return;

    screenStreamRef.current = displayStream;
    setScreenStream(displayStream);
    setIsScreenSharing(true);

    screenTrack.onended = () => {
      void stopScreenShare();
    };

    for (const [peerId, pc] of peersRef.current.entries()) {
      const sender = pc.getSenders().find((s) => s.track?.kind === "video");
      if (sender) {
        await sender.replaceTrack(screenTrack);
      } else if (localStreamRef.current) {
        pc.addTrack(screenTrack, localStreamRef.current);
        await createAndSendOffer(peerId);
      }
    }
    onScreenShareRef.current?.(true);
  }, [createAndSendOffer, stopScreenShare]);

  const cleanupMediaAndPeers = useCallback(() => {
    if (speakingTimerRef.current) {
      window.clearInterval(speakingTimerRef.current);
      speakingTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    for (const pc of peersRef.current.values()) {
      try {
        pc.close();
      } catch {
        /* ignore */
      }
    }
    peersRef.current.clear();
    pendingIceRef.current.clear();

    setLocalStream(null);
    setScreenStream(null);
    setRemoteStreams({});
    setIsMuted(false);
    setIsCameraOn(false);
    setIsScreenSharing(false);
    setLocalSpeaking(false);
    setConnectionQuality("connecting");
  }, []);

  useEffect(() => {
    return () => {
      cleanupMediaAndPeers();
    };
  }, [cleanupMediaAndPeers]);

  return {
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
    setIceConfig,
    acquireLocalMedia,
    getOrCreatePeerConnection,
    createAndSendOffer,
    handleRemoteOffer,
    handleRemoteAnswer,
    handleRemoteIceCandidate,
    removePeer,
    toggleMute,
    toggleCamera,
    switchMediaDevice,
    startScreenShare,
    stopScreenShare,
    cleanupMediaAndPeers,
  };
}
