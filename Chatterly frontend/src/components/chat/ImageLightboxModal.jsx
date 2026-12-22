import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Download, X } from "lucide-react";
import { resolveMediaUrl } from "../../services/api.js";
import { downloadAuthorizedAttachment } from "../../services/messageService.js";
import { useToast } from "../../context/ToastContext.jsx";

export default function ImageLightboxModal({ attachment, onClose }) {
  const { showToast } = useToast();
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!attachment) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", handleKey);
    };
  }, [attachment, onClose]);

  if (!attachment) return null;

  const src = resolveMediaUrl(attachment.file);

  async function handleDownload() {
    if (downloading) return;
    setDownloading(true);
    try {
      await downloadAuthorizedAttachment(attachment.id, attachment.file_name);
    } catch (err) {
      showToast(err?.message || "Could not download image.", "error");
    } finally {
      setDownloading(false);
    }
  }

  return createPortal(
    <div
      className="chat-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={attachment.file_name || "Image preview"}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="chat-lightbox-shell">
        <header className="chat-lightbox-head">
          <div className="chat-lightbox-title">
            <strong>{attachment.file_name || "Photo"}</strong>
            {attachment.width && attachment.height && (
              <span>
                {attachment.width} × {attachment.height}
              </span>
            )}
          </div>
          <div className="chat-lightbox-actions">
            <button
              type="button"
              className="status-viewer-icon-btn"
              onClick={handleDownload}
              disabled={downloading}
              aria-label="Download image"
              title="Download"
            >
              <Download size={18} />
            </button>
            <button
              type="button"
              className="status-viewer-icon-btn"
              onClick={onClose}
              aria-label="Close preview"
            >
              <X size={20} />
            </button>
          </div>
        </header>

        <div className="chat-lightbox-stage">
          <img src={src} alt={attachment.file_name || "Attachment preview"} />
        </div>
      </div>
    </div>,
    document.body,
  );
}

