import { useEffect, useRef, useState } from "react";
import {
  FileVideo,
  Image as ImageIcon,
  Palette,
  Send,
  Type,
  Upload,
  X,
} from "lucide-react";
import Modal from "../common/Modal.jsx";
import StatusAudiencePicker from "./StatusAudiencePicker.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ALLOWED_VIDEO_MIME_TYPES,
  MAX_STATUS_IMAGE_BYTES,
  MAX_STATUS_TEXT_LENGTH,
  MAX_STATUS_VIDEO_BYTES,
  STATUS_BG_COLORS,
  STATUS_FONT_STYLES,
  createStatus,
} from "../../services/statusService.js";

const TABS = [
  { id: "text", label: "Text", Icon: Type },
  { id: "image", label: "Photo", Icon: ImageIcon },
  { id: "video", label: "Video", Icon: FileVideo },
];

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function CreateStatusModal({ open, onClose, onCreated }) {
  const { showToast } = useToast();
  const fileInputRef = useRef(null);

  const [statusType, setStatusType] = useState("text");
  const [textContent, setTextContent] = useState("");
  const [backgroundColor, setBackgroundColor] = useState(STATUS_BG_COLORS[1]);
  const [fontStyle, setFontStyle] = useState("sans");

  const [mediaFile, setMediaFile] = useState(null);
  const [mediaPreviewUrl, setMediaPreviewUrl] = useState("");

  const [audience, setAudience] = useState({
    privacy_type: "my_friends",
    excluded_user_ids: [],
    included_user_ids: [],
  });

  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    return () => {
      if (mediaPreviewUrl && mediaPreviewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(mediaPreviewUrl);
      }
    };
  }, [mediaPreviewUrl]);

  function clearMedia() {
    if (mediaPreviewUrl && mediaPreviewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(mediaPreviewUrl);
    }
    setMediaFile(null);
    setMediaPreviewUrl("");
    setUploadProgress(0);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function handleTabChange(nextTab) {
    if (submitting || nextTab === statusType) return;
    setStatusType(nextTab);
    setError("");
    clearMedia();
  }

  function handleClose() {
    if (submitting) return;
    setTextContent("");
    setError("");
    clearMedia();
    setStatusType("text");
    onClose();
  }

  function handleFileSelected(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError("");

    if (statusType === "image") {
      if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.type)) {
        setError("Unsupported image type. Use JPEG, PNG, or WEBP.");
        return;
      }
      if (file.size > MAX_STATUS_IMAGE_BYTES) {
        setError("Image size must not exceed 10 MB.");
        return;
      }
    } else if (statusType === "video") {
      if (!ALLOWED_VIDEO_MIME_TYPES.includes(file.type)) {
        setError("Unsupported video type. Use MP4, MOV, M4V, or WebM.");
        return;
      }
      if (file.size > MAX_STATUS_VIDEO_BYTES) {
        setError("Video size must not exceed 50 MB.");
        return;
      }
    }

    if (mediaPreviewUrl && mediaPreviewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(mediaPreviewUrl);
    }
    setMediaFile(file);
    setMediaPreviewUrl(URL.createObjectURL(file));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting) return;
    setError("");

    if (statusType === "text" && !textContent.trim()) {
      setError("Write something to share on your status.");
      return;
    }
    if ((statusType === "image" || statusType === "video") && !mediaFile) {
      setError(
        `Select a ${statusType === "image" ? "photo" : "video"} file to upload.`,
      );
      return;
    }
    if (
      audience.privacy_type === "only_share_with" &&
      audience.included_user_ids.length === 0
    ) {
      setError("Select at least one friend when using 'Only share with'.");
      return;
    }

    setSubmitting(true);
    setUploadProgress(0);
    try {
      const created = await createStatus({
        status_type: statusType,
        text_content: textContent.trim(),
        background_color: backgroundColor,
        font_style: fontStyle,
        media_file: mediaFile,
        privacy_type: audience.privacy_type,
        excluded_user_ids: audience.excluded_user_ids,
        included_user_ids: audience.included_user_ids,
        onProgress: mediaFile ? setUploadProgress : null,
      });
      showToast("Status published! Visible for 24 hours.", "success");
      setTextContent("");
      clearMedia();
      setStatusType("text");
      onCreated?.(created);
      onClose();
    } catch (err) {
      setError(err?.message || "Could not publish status.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} title="Create status update" onClose={handleClose}>
      <form className="status-composer-form" onSubmit={handleSubmit}>
        {/* Type Selector Tabs */}
        <div className="status-composer-tabs" role="tablist">
          {TABS.map(({ id, label, Icon }) => {
            const active = statusType === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={submitting}
                className={`status-composer-tab ${active ? "is-active" : ""}`}
                onClick={() => handleTabChange(id)}
              >
                <Icon size={15} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Mode 1: Styled Text Status */}
        {statusType === "text" && (
          <>
            <div
              className={`status-text-preview font-${fontStyle}`}
              style={{ backgroundColor }}
            >
              <textarea
                rows={4}
                maxLength={MAX_STATUS_TEXT_LENGTH}
                value={textContent}
                onChange={(e) => {
                  setTextContent(e.target.value);
                  setError("");
                }}
                placeholder="Type a status update…"
                disabled={submitting}
                aria-label="Status text content"
              />
              <span className="status-text-counter">
                {textContent.length}/{MAX_STATUS_TEXT_LENGTH}
              </span>
            </div>

            <div className="status-style-bar">
              <div className="status-color-swatches" aria-label="Background color">
                <Palette size={15} />
                {STATUS_BG_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    className={`status-swatch ${backgroundColor === hex ? "is-selected" : ""}`}
                    style={{ backgroundColor: hex }}
                    onClick={() => setBackgroundColor(hex)}
                    aria-label={`Color ${hex}`}
                    disabled={submitting}
                  />
                ))}
              </div>

              <div className="status-font-pills" aria-label="Font style">
                {STATUS_FONT_STYLES.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`status-font-pill ${fontStyle === f.id ? "is-selected" : ""}`}
                    onClick={() => setFontStyle(f.id)}
                    disabled={submitting}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {/* Mode 2 & 3: Photo / Video Upload + Preview */}
        {(statusType === "image" || statusType === "video") && (
          <>
            {!mediaFile ? (
              <label className="status-upload-dropzone">
                <Upload size={24} />
                <strong>
                  Select a {statusType === "image" ? "photo" : "video"} to share
                </strong>
                <small>
                  {statusType === "image"
                    ? "JPEG, PNG, or WEBP · Max 10 MB"
                    : "MP4, MOV, M4V, or WebM · Max 50 MB"}
                </small>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={
                    statusType === "image"
                      ? "image/jpeg,image/png,image/webp"
                      : "video/mp4,video/quicktime,video/webm,video/x-m4v"
                  }
                  onChange={handleFileSelected}
                  className="sr-only"
                  disabled={submitting}
                />
              </label>
            ) : (
              <div className="status-media-preview-box">
                <button
                  type="button"
                  className="status-media-clear-btn"
                  onClick={clearMedia}
                  disabled={submitting}
                  aria-label="Remove selected media"
                >
                  <X size={15} />
                </button>

                {statusType === "image" ? (
                  <img
                    src={mediaPreviewUrl}
                    alt="Selected status preview"
                    className="status-media-preview-el"
                  />
                ) : (
                  <video
                    src={mediaPreviewUrl}
                    controls
                    muted
                    playsInline
                    className="status-media-preview-el"
                  />
                )}

                <div className="status-media-file-meta">
                  <span>{mediaFile.name}</span>
                  <span>{formatBytes(mediaFile.size)}</span>
                </div>
              </div>
            )}

            <label className="status-caption-field">
              <span>Caption (optional)</span>
              <input
                type="text"
                maxLength={MAX_STATUS_TEXT_LENGTH}
                value={textContent}
                onChange={(e) => setTextContent(e.target.value)}
                placeholder="Add a caption…"
                disabled={submitting}
              />
            </label>
          </>
        )}

        {/* Audience Selector */}
        <StatusAudiencePicker
          privacyType={audience.privacy_type}
          excludedUserIds={audience.excluded_user_ids}
          includedUserIds={audience.included_user_ids}
          onChange={setAudience}
          disabled={submitting}
        />

        {/* Upload Progress Bar */}
        {submitting && mediaFile && (
          <div className="status-upload-progress" role="progressbar" aria-valuenow={uploadProgress}>
            <div
              className="status-upload-progress-fill"
              style={{ width: `${uploadProgress}%` }}
            />
            <span>Uploading… {uploadProgress}%</span>
          </div>
        )}

        {error && (
          <div className="auth-error" role="alert">
            {error}
          </div>
        )}

        <div className="status-composer-actions">
          <button
            type="button"
            className="secondary-action"
            onClick={handleClose}
            disabled={submitting}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="primary-action"
            disabled={submitting}
          >
            <Send size={15} />
            {submitting ? "Publishing…" : "Publish status"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
