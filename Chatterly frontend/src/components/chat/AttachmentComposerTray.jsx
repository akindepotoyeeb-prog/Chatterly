import { FileText, Film, X } from "lucide-react";

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function AttachmentComposerTray({
  items,
  uploading,
  uploadProgress,
  onRemove,
  onCancelUpload,
}) {
  if (!items || items.length === 0) return null;

  return (
    <div className="composer-attachment-tray" aria-label="Selected attachments">
      <div className="composer-attachment-strip">
        {items.map((item) => (
          <div className="composer-att-chip" key={item.id}>
            {item.category === "image" && item.previewUrl ? (
              <img
                src={item.previewUrl}
                alt={item.file.name}
                className="composer-att-thumb"
              />
            ) : item.category === "video" ? (
              <div className="composer-att-icon-box">
                <Film size={18} />
              </div>
            ) : (
              <div className="composer-att-icon-box">
                <FileText size={18} />
              </div>
            )}

            <div className="composer-att-meta">
              <strong title={item.file.name}>{item.file.name}</strong>
              <small>{formatBytes(item.file.size)}</small>
            </div>

            {!uploading && (
              <button
                type="button"
                className="composer-att-remove"
                onClick={() => onRemove(item.id)}
                aria-label={`Remove ${item.file.name}`}
              >
                <X size={13} />
              </button>
            )}
          </div>
        ))}
      </div>

      {uploading && (
        <div className="composer-upload-bar">
          <div className="composer-upload-track" role="progressbar" aria-valuenow={uploadProgress}>
            <div
              className="composer-upload-fill"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
          <span>Uploading… {uploadProgress}%</span>
          {onCancelUpload && (
            <button
              type="button"
              className="composer-upload-cancel"
              onClick={onCancelUpload}
            >
              Cancel
            </button>
          )}
        </div>
      )}
    </div>
  );
}