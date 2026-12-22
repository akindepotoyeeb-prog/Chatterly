import { useEffect, useState } from "react";
import { Download, Eye, EyeOff, FileText, Lock, } from "lucide-react";
import { getAccessToken } from "../../services/api.js";
import { decryptEnvelopeToBytes } from "../../utils/cryptoEngine.js";
import VoiceNotePlayer from "./VoiceNotePlayer.jsx";

function formatFileSize(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

async function fetchAuthorizedBlob(url, { isEncrypted = false, userId = null, envelope = null } = {}) {
  const token = getAccessToken();
  const res = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (res.status === 410) {
    const err = new Error("View-once media has already been viewed and is no longer available.");
    err.status = 410;
    throw err;
  }
  if (!res.ok) {
    throw new Error("Could not retrieve attachment.");
  }
  const buf = await res.arrayBuffer();
  if (isEncrypted) {
    const plainBytes = await decryptEnvelopeToBytes(userId, envelope);
    return new Blob([plainBytes]);
  }
  return new Blob([buf], { type: res.headers.get("Content-Type") || "application/octet-stream" });
}

function ViewOnceAttachmentCard({ attachment, isOwn, userId, envelope, onOpenImage }) {
  const [consumed, setConsumed] = useState(Boolean(attachment.isViewed));
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const [videoUrl, setVideoUrl] = useState("");

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  const isVideo = attachment.attachmentType === "video";

  async function handleOpenViewOnce() {
    if (isOwn || consumed || opening) return;
    setOpening(true);
    setError("");
    try {
      const blob = await fetchAuthorizedBlob(attachment.downloadUrl, {
        isEncrypted: attachment.isEncrypted,
        userId,
        envelope,
      });
      const objectUrl = URL.createObjectURL(blob);
      setConsumed(true);
      if (isVideo) {
        setVideoUrl(objectUrl);
      } else {
        onOpenImage?.({
          ...attachment,
          file: objectUrl,
          downloadUrl: objectUrl,
          isViewOnce: true,
        });
      }
    } catch (err) {
      if (err?.status === 410) {
        setConsumed(true);
      }
      setError(err?.message || "Unable to open view-once media.");
    } finally {
      setOpening(false);
    }
  }

  if (videoUrl) {
    return (
      <div className="msg-att-video-wrap">
        <video
          src={videoUrl}
          controls
          autoPlay
          playsInline
          className="msg-att-video"
          onEnded={() => {
            URL.revokeObjectURL(videoUrl);
            setVideoUrl("");
          }}
        />
      </div>
    );
  }

  return (
    <button
      type="button"
      className="msg-att-doc"
      disabled={isOwn || consumed || opening}
      onClick={() => void handleOpenViewOnce()}
      style={{ opacity: consumed ? 0.65 : 1 }}
    >
      <div className="msg-att-doc-icon">
        {consumed ? <EyeOff size={18} /> : <Eye size={18} />}
      </div>
      <div className="msg-att-doc-meta">
        <strong>
          {isOwn
            ? `Sent view-once ${isVideo ? "video" : "photo"}`
            : consumed
              ? "Opened · View-once media expired"
              : opening
                ? "Opening…"
                : `Tap to view ${isVideo ? "video" : "photo"} once`}
        </strong>
        <span>
          {error ||
            (isOwn
              ? "Only the recipient can open this once"
              : consumed
                ? "No longer available"
                : "Disappears immediately after viewing")}
        </span>
      </div>
    </button>
  );
}

function EncryptedSingleAttachment({ attachment, userId, envelope, onOpenImage }) {
  const [blobUrl, setBlobUrl] = useState("");
  const [decryptFailed, setDecryptFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl = "";

    async function decryptMedia() {
      try {
        const blob = await fetchAuthorizedBlob(attachment.downloadUrl, {
          isEncrypted: true,
          userId,
          envelope,
        });
        if (!active) return;
        const typedBlob = attachment.mimeType
          ? new Blob([blob], { type: attachment.mimeType })
          : blob;
        createdUrl = URL.createObjectURL(typedBlob);
        setBlobUrl(createdUrl);
      } catch {
        if (active) setDecryptFailed(true);
      }
    }

    if (attachment.attachmentType !== "document") {
      void decryptMedia();
    }

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [attachment, userId, envelope]);

  async function handleDownloadDecryptedDoc() {
    try {
      const blob = await fetchAuthorizedBlob(attachment.downloadUrl, {
        isEncrypted: true,
        userId,
        envelope,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = attachment.fileName || "decrypted-file";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch {
      setDecryptFailed(true);
    }
  }

  if (decryptFailed) {
    return (
      <div className="msg-att-doc">
        <div className="msg-att-doc-icon">
          <Lock size={18} />
        </div>
        <div className="msg-att-doc-meta">
          <strong>Encrypted {attachment.attachmentType}</strong>
          <span>Key unavailable on this device</span>
        </div>
      </div>
    );
  }

  if (attachment.attachmentType === "voice") {
    return blobUrl ? (
      <VoiceNotePlayer
        src={blobUrl}
        durationSeconds={attachment.durationSeconds}
        waveform={attachment.waveform}
      />
    ) : (
      <div className="msg-att-doc">
        <span className="muted">Decrypting voice note…</span>
      </div>
    );
  }

  if (attachment.attachmentType === "image") {
    return blobUrl ? (
      <button
        type="button"
        className="msg-att-image-btn"
        onClick={() =>
          onOpenImage?.({ ...attachment, file: blobUrl, downloadUrl: blobUrl })
        }
        aria-label={`View encrypted image ${attachment.fileName}`}
      >
        <img src={blobUrl} alt={attachment.fileName} loading="lazy" />
      </button>
    ) : (
      <div className="msg-att-doc">
        <span className="muted">Decrypting photo…</span>
      </div>
    );
  }

  if (attachment.attachmentType === "video") {
    return blobUrl ? (
      <div className="msg-att-video-wrap">
        <video src={blobUrl} controls preload="metadata" playsInline className="msg-att-video" />
      </div>
    ) : (
      <div className="msg-att-doc">
        <span className="muted">Decrypting video…</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      className="msg-att-doc"
      onClick={() => void handleDownloadDecryptedDoc()}
    >
      <div className="msg-att-doc-icon">
        <FileText size={18} />
      </div>
      <div className="msg-att-doc-meta">
        <strong>{attachment.fileName}</strong>
        <span>{formatFileSize(attachment.fileSize)} · E2EE</span>
      </div>
      <Download size={16} />
    </button>
  );
}

export default function MessageAttachments({
  attachments,
  isOwn = false,
  userId = null,
  encryptedPayload = null,
  onOpenImage,
}) {
  if (!Array.isArray(attachments) || attachments.length === 0) return null;

  const viewOnceAtt = attachments.find((a) => a.isViewOnce);
  if (viewOnceAtt) {
    return (
      <div className="msg-attachments">
        <ViewOnceAttachmentCard
          attachment={viewOnceAtt}
          isOwn={isOwn}
          userId={userId}
          envelope={encryptedPayload}
          onOpenImage={onOpenImage}
        />
      </div>
    );
  }

  if (attachments.some((a) => a.isEncrypted)) {
    return (
      <div className="msg-attachments">
        {attachments.map((att) => (
          <EncryptedSingleAttachment
            key={att.id}
            attachment={att}
            userId={userId}
            envelope={encryptedPayload}
            onOpenImage={onOpenImage}
          />
        ))}
      </div>
    );
  }

  const images = attachments.filter((a) => a.attachmentType === "image");
  const videos = attachments.filter((a) => a.attachmentType === "video");
  const docs = attachments.filter((a) => a.attachmentType === "document");
  const voices = attachments.filter((a) => a.attachmentType === "voice");

  return (
    <div className="msg-attachments">
      {voices.map((v) => (
        <VoiceNotePlayer
          key={v.id}
          src={v.file || v.downloadUrl}
          durationSeconds={v.durationSeconds}
          waveform={v.waveform}
        />
      ))}

      {images.length > 0 && (
        <div
          className={`msg-att-image-grid ${
            images.length === 1 ? "is-single" : images.length === 2 ? "is-double" : "is-multi"
          }`}
        >
          {images.map((img) => (
            <button
              key={img.id}
              type="button"
              className="msg-att-image-btn"
              onClick={() => onOpenImage?.(img)}
              aria-label={`View image ${img.fileName}`}
            >
              <img src={img.file} alt={img.fileName} loading="lazy" />
            </button>
          ))}
        </div>
      )}

      {videos.map((vid) => (
        <div key={vid.id} className="msg-att-video-wrap">
          <video
            src={vid.file}
            controls
            preload="metadata"
            playsInline
            className="msg-att-video"
          />

          {vid.fileName}
        </div>

      ))}
      {docs.map((doc) => (
        <a
          key={doc.id}
          href={doc.downloadUrl || doc.file}
          target="_blank"
          rel="noopener noreferrer"
          className="msg-att-doc"
          download={doc.fileName}
        >

          {doc.fileName}
          {formatFileSize(doc.fileSize)}

        </a>

      ))}
    </div>
  );
}