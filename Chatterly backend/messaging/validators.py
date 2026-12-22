import os
import uuid
from PIL import Image, UnidentifiedImageError
from rest_framework.exceptions import ValidationError

MAX_ATTACHMENTS_PER_MESSAGE = 10
MAX_IMAGE_ATTACHMENT_BYTES = 15 * 1024 * 1024     # 15 MB
MAX_VIDEO_ATTACHMENT_BYTES = 50 * 1024 * 1024     # 50 MB
MAX_DOCUMENT_ATTACHMENT_BYTES = 25 * 1024 * 1024  # 25 MB
MAX_VOICE_ATTACHMENT_BYTES = 15 * 1024 * 1024     # 15 MB
MAX_VOICE_DURATION_SECONDS = 300                  # 5 minutes

IMAGE_FORMAT_MAP = {
    "JPEG": ("image/jpeg", ".jpg"),
    "PNG": ("image/png", ".png"),
    "WEBP": ("image/webp", ".webp"),
}
ALLOWED_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}

ALLOWED_VIDEO_EXTS = {".mp4", ".mov", ".m4v", ".webm"}
ISO_BMFF_VIDEO_BRANDS = {
    b"isom", b"iso2", b"iso3", b"iso4", b"iso5", b"iso6",
    b"mp41", b"mp42", b"avc1", b"hvc1", b"hev1",
    b"M4V ", b"qt  ", b"mmp4", b"3gp4", b"3gp5", b"3gp6", b"dash",
}

DOCUMENT_MIME_MAP = {
    ".pdf": "application/pdf",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xls": "application/vnd.ms-excel",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".ppt": "application/vnd.ms-powerpoint",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".txt": "text/plain",
    ".csv": "text/csv",
}
OOXML_EXTS = {".docx", ".xlsx", ".pptx"}
OLE2_EXTS = {".doc", ".xls", ".ppt"}
TEXT_DOC_EXTS = {".txt", ".csv"}

ALLOWED_VOICE_EXTS = {".webm", ".ogg", ".opus", ".mp3", ".m4a", ".aac", ".wav"}
ISO_BMFF_AUDIO_BRANDS = {b"M4A ", b"isom", b"iso2", b"mp41", b"mp42", b"3gp4"}

EXECUTABLE_PREFIXES = (
    b"MZ",              # Windows PE executable / DLL
    b"\x7fELF",         # Linux ELF binary
    b"\xfe\xed\xfa",    # Mach-O
    b"\xcf\xfa\xed\xfe",
    b"#!",              # Shell / script shebang
)

def sanitize_display_filename(raw_name: str, fallback_ext: str = "") -> str:
    base = os.path.basename(str(raw_name or "")).strip()
    base = base.replace("\x00", "")
    if not base:
        base = f"attachment{fallback_ext}"
    return base[:255]

def detect_attachment_category(uploaded_file, explicit_type: str | None = None) -> str:
    if explicit_type in ("image", "video", "document", "voice"):
        return explicit_type

    _, ext = os.path.splitext(uploaded_file.name or "")
    ext_lower = ext.lower()
    content_type = (getattr(uploaded_file, "content_type", "") or "").lower()

    if content_type.startswith("audio/") or ext_lower in {".ogg", ".opus", ".mp3", ".m4a", ".aac", ".wav"}:
        return "voice"
    if ext_lower in ALLOWED_IMAGE_EXTS or content_type.startswith("image/"):
        return "image"
    if ext_lower in ALLOWED_VIDEO_EXTS or content_type.startswith("video/"):
        return "video"
    if ext_lower in DOCUMENT_MIME_MAP:
        return "document"

    raise ValidationError(
        {"files": f"Unsupported file type '{ext_lower or content_type or 'unknown'}'."}
    )

def validate_image_attachment(uploaded_file) -> dict:
    if not uploaded_file or uploaded_file.size <= 0:
        raise ValidationError({"files": "Uploaded image file is empty."})
    if uploaded_file.size > MAX_IMAGE_ATTACHMENT_BYTES:
        raise ValidationError({"files": "Image attachment cannot exceed 15 MB."})

    original_name = sanitize_display_filename(uploaded_file.name, ".jpg")
    _, ext = os.path.splitext(original_name)
    if ext.lower() not in ALLOWED_IMAGE_EXTS:
        raise ValidationError({"files": "Unsupported image extension. Allowed: .jpg, .jpeg, .png, .webp."})

    try:
        uploaded_file.seek(0)
        with Image.open(uploaded_file) as img:
            img.verify()

        uploaded_file.seek(0)
        with Image.open(uploaded_file) as img:
            detected_format = (img.format or "").upper()
            width, height = img.size
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
        raise ValidationError({"files": "Invalid or corrupted image attachment."}) from exc
    finally:
        uploaded_file.seek(0)

    if detected_format not in IMAGE_FORMAT_MAP:
        raise ValidationError({"files": "Only JPEG, PNG, and WEBP image attachments are allowed."})
    if width <= 0 or height <= 0 or width > 12000 or height > 12000:
        raise ValidationError({"files": "Image dimensions are out of supported bounds."})

    mime_type, canonical_ext = IMAGE_FORMAT_MAP[detected_format]
    file_size = int(uploaded_file.size)
    uploaded_file.name = f"{uuid.uuid4().hex}{canonical_ext}"

    return {
        "attachment_type": "image",
        "file_name": original_name,
        "file_size": file_size,
        "mime_type": mime_type,
        "width": int(width),
        "height": int(height),
        "duration_seconds": None,
        "waveform": [],
    }

def validate_video_attachment(uploaded_file) -> dict:
    if not uploaded_file or uploaded_file.size <= 0:
        raise ValidationError({"files": "Uploaded video file is empty."})
    if uploaded_file.size > MAX_VIDEO_ATTACHMENT_BYTES:
        raise ValidationError({"files": "Video attachment cannot exceed 50 MB."})

    original_name = sanitize_display_filename(uploaded_file.name, ".mp4")
    _, ext = os.path.splitext(original_name)
    ext_lower = ext.lower()
    if ext_lower not in ALLOWED_VIDEO_EXTS:
        raise ValidationError({"files": "Unsupported video extension. Allowed: .mp4, .mov, .m4v, .webm."})

    uploaded_file.seek(0)
    header = uploaded_file.read(64)
    uploaded_file.seek(0)

    if len(header) < 12:
        raise ValidationError({"files": "Invalid or truncated video file."})

    detected_mime = None
    canonical_ext = None

    if header[4:8] == b"ftyp":
        box_size = int.from_bytes(header[0:4], byteorder="big")
        major_brand = header[8:12]
        if box_size >= 16 and major_brand in ISO_BMFF_VIDEO_BRANDS:
            if major_brand == b"qt  " or ext_lower == ".mov":
                detected_mime = "video/quicktime"
                canonical_ext = ".mov"
            else:
                detected_mime = "video/mp4"
                canonical_ext = ".mp4"
    elif header[:4] == b"\x1a\x45\xdf\xa3" and b"webm" in header.lower():
        detected_mime = "video/webm"
        canonical_ext = ".webm"

    if not detected_mime or not canonical_ext:
        raise ValidationError({"files": "Invalid video container. Only MP4, MOV, and WebM videos are allowed."})

    file_size = int(uploaded_file.size)
    uploaded_file.name = f"{uuid.uuid4().hex}{canonical_ext}"

    return {
        "attachment_type": "video",
        "file_name": original_name,
        "file_size": file_size,
        "mime_type": detected_mime,
        "width": None,
        "height": None,
        "duration_seconds": None,
        "waveform": [],
    }

def validate_document_attachment(uploaded_file) -> dict:
    if not uploaded_file or uploaded_file.size <= 0:
        raise ValidationError({"files": "Uploaded document is empty."})
    if uploaded_file.size > MAX_DOCUMENT_ATTACHMENT_BYTES:
        raise ValidationError({"files": "Document attachment cannot exceed 25 MB."})

    original_name = sanitize_display_filename(uploaded_file.name, ".pdf")
    _, ext = os.path.splitext(original_name)
    ext_lower = ext.lower()
    if ext_lower not in DOCUMENT_MIME_MAP:
        raise ValidationError(
            {"files": "Unsupported document type. Allowed: PDF, DOC, DOCX, XLS, XLSX, PPT, PPTX, TXT, CSV."}
        )

    uploaded_file.seek(0)
    header = uploaded_file.read(512)
    uploaded_file.seek(0)

    for bad_sig in EXECUTABLE_PREFIXES:
        if header.startswith(bad_sig):
            raise ValidationError({"files": "Executable files are not permitted."})

    if ext_lower == ".pdf":
        if not header.startswith(b"%PDF-"):
            raise ValidationError({"files": "Invalid PDF file header."})
    elif ext_lower in OOXML_EXTS:
        if not header.startswith(b"PK\x03\x04"):
            raise ValidationError({"files": f"Invalid {ext_lower.upper()} archive signature."})
    elif ext_lower in OLE2_EXTS:
        if not header.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
            raise ValidationError({"files": f"Invalid {ext_lower.upper()} binary signature."})
    elif ext_lower in TEXT_DOC_EXTS:
        if b"\x00" in header:
            raise ValidationError({"files": "Binary content is not allowed in text/CSV documents."})
        try:
            header.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise ValidationError({"files": "Text and CSV files must be valid UTF-8."}) from exc

    file_size = int(uploaded_file.size)
    uploaded_file.name = f"{uuid.uuid4().hex}{ext_lower}"

    return {
        "attachment_type": "document",
        "file_name": original_name,
        "file_size": file_size,
        "mime_type": DOCUMENT_MIME_MAP[ext_lower],
        "width": None,
        "height": None,
        "duration_seconds": None,
        "waveform": [],
    }

def validate_voice_attachment(
    uploaded_file,
    duration_seconds: int | None = None,
    waveform: list | None = None,
) -> dict:
    if not uploaded_file or uploaded_file.size <= 0:
        raise ValidationError({"files": "Recorded voice note is empty."})
    if uploaded_file.size > MAX_VOICE_ATTACHMENT_BYTES:
        raise ValidationError({"files": "Voice note cannot exceed 15 MB."})

    original_name = sanitize_display_filename(uploaded_file.name, ".webm")
    _, ext = os.path.splitext(original_name)
    ext_lower = ext.lower()
    if ext_lower not in ALLOWED_VOICE_EXTS:
        raise ValidationError(
            {"files": "Unsupported audio format. Allowed: WEBM, OGG, OPUS, MP3, M4A, AAC, WAV."}
        )

    uploaded_file.seek(0)
    header = uploaded_file.read(64)
    uploaded_file.seek(0)

    if len(header) < 8:
        raise ValidationError({"files": "Invalid or truncated audio recording."})

    detected_mime = None
    canonical_ext = None

    if header[:4] == b"\x1a\x45\xdf\xa3":
        detected_mime = "audio/webm"
        canonical_ext = ".webm"
    elif header[:4] == b"OggS":
        detected_mime = "audio/ogg"
        canonical_ext = ".ogg"
    elif header[:3] == b"ID3" or (header[0] == 0xFF and (header[1] & 0xE0) == 0xE0):
        detected_mime = "audio/mpeg"
        canonical_ext = ".mp3"
    elif header[:4] == b"RIFF" and header[8:12] == b"WAVE":
        detected_mime = "audio/wav"
        canonical_ext = ".wav"
    elif header[4:8] == b"ftyp" and header[8:12] in ISO_BMFF_AUDIO_BRANDS:
        detected_mime = "audio/mp4"
        canonical_ext = ".m4a"
    elif header[0] == 0xFF and (header[1] & 0xF6) == 0xF0:
        detected_mime = "audio/aac"
        canonical_ext = ".aac"

    if not detected_mime or not canonical_ext:
        raise ValidationError({"files": "Invalid or unrecognized audio container signature."})

    clean_duration = None
    if duration_seconds is not None:
        try:
            clean_duration = int(duration_seconds)
        except (TypeError, ValueError) as exc:
            raise ValidationError({"duration_seconds": "Duration must be a whole number of seconds."}) from exc
        if clean_duration < 0 or clean_duration > MAX_VOICE_DURATION_SECONDS:
            raise ValidationError(
                {"duration_seconds": f"Voice note duration must be between 0 and {MAX_VOICE_DURATION_SECONDS} seconds."}
            )

    clean_waveform = []
    if isinstance(waveform, list):
        for sample in waveform[:64]:
            try:
                val = float(sample)
                clean_waveform.append(round(max(0.05, min(1.0, val)), 3))
            except (TypeError, ValueError):
                continue

    file_size = int(uploaded_file.size)
    uploaded_file.name = f"{uuid.uuid4().hex}{canonical_ext}"

    return {
        "attachment_type": "voice",
        "file_name": original_name,
        "file_size": file_size,
        "mime_type": detected_mime,
        "width": None,
        "height": None,
        "duration_seconds": clean_duration,
        "waveform": clean_waveform,
    }


def validate_and_prepare_attachment(
    uploaded_file,
    explicit_type: str | None = None,
    duration_seconds: int | None = None,
    waveform: list | None = None,
    is_encrypted: bool = False,
) -> dict:
    category = detect_attachment_category(uploaded_file, explicit_type=explicit_type)
    if is_encrypted:
        if not uploaded_file or uploaded_file.size <= 0:
            raise ValidationError({"files": "Encrypted attachment is empty."})
        if uploaded_file.size > MAX_VIDEO_ATTACHMENT_BYTES:
            raise ValidationError({"files": "Encrypted attachment cannot exceed 50 MB."})
        original_name = sanitize_display_filename(uploaded_file.name, ".enc")
        file_size = int(uploaded_file.size)
        uploaded_file.name = f"{uuid.uuid4().hex}.enc"
        return {
            "attachment_type": category,
            "file_name": original_name,
            "file_size": file_size,
            "mime_type": "application/octet-stream",
            "width": None,
            "height": None,
            "duration_seconds": int(duration_seconds) if duration_seconds is not None else None,
            "waveform": waveform if isinstance(waveform, list) else [],
        }
    if category == "image":
        return validate_image_attachment(uploaded_file)
    if category == "video":
        return validate_video_attachment(uploaded_file)
    if category == "document":
        return validate_document_attachment(uploaded_file)
    if category == "voice":
        return validate_voice_attachment(
            uploaded_file,
            duration_seconds=duration_seconds,
            waveform=waveform,
        )
    raise ValidationError({"files": "Unsupported attachment type."})

