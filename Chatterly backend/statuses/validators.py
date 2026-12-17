import os
import re
import uuid
from PIL import Image, UnidentifiedImageError
from rest_framework.exceptions import ValidationError

MAX_TEXT_STATUS_LENGTH = 700
MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024  # 10 MB
MAX_VIDEO_SIZE_BYTES = 50 * 1024 * 1024  # 50 MB

ALLOWED_FONT_STYLES = {"sans", "serif", "mono", "display"}
HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")

IMAGE_FORMAT_MAP = {
    "JPEG": ("image/jpeg", ".jpg"),
    "PNG": ("image/png", ".png"),
    "WEBP": ("image/webp", ".webp"),
}
ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}

ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".mov", ".m4v", ".webm"}
ISO_BMFF_BRANDS = {
    b"isom",
    b"iso2",
    b"iso3",
    b"iso4",
    b"iso5",
    b"iso6",
    b"mp41",
    b"mp42",
    b"avc1",
    b"hvc1",
    b"hev1",
    b"M4V ",
    b"M4A ",
    b"qt  ",
    b"mmp4",
    b"3gp4",
    b"3gp5",
    b"3gp6",
    b"dash",
}


def validate_text_fields(
    status_type: str,
    text_content: str,
    background_color: str = "#0f172a",
    font_style: str = "sans",
) -> tuple[str, str, str]:
    clean_text = (text_content or "").strip()
    if status_type == "text" and not clean_text:
        raise ValidationError({"text_content": "Text content is required for a text status."})

    if len(clean_text) > MAX_TEXT_STATUS_LENGTH:
        raise ValidationError(
            {"text_content": f"Status text cannot exceed {MAX_TEXT_STATUS_LENGTH} characters."}
        )

    clean_bg = (background_color or "#0f172a").strip()
    if not HEX_COLOR_RE.fullmatch(clean_bg):
        raise ValidationError(
            {"background_color": "Background color must be a valid 6-digit hex code (e.g. #0f172a)."}
        )

    clean_font = (font_style or "sans").strip().lower()
    if clean_font not in ALLOWED_FONT_STYLES:
        raise ValidationError(
            {"font_style": f"Font style must be one of: {', '.join(sorted(ALLOWED_FONT_STYLES))}."}
        )

    return clean_text, clean_bg.lower(), clean_font


def validate_and_prepare_image(uploaded_file) -> dict:
    if not uploaded_file:
        raise ValidationError({"media_file": "An image file is required for an image status."})

    if uploaded_file.size <= 0:
        raise ValidationError({"media_file": "Uploaded image file is empty."})

    if uploaded_file.size > MAX_IMAGE_SIZE_BYTES:
        raise ValidationError({"media_file": "Image size cannot exceed 10 MB."})

    _, ext = os.path.splitext(uploaded_file.name or "")
    if ext.lower() not in ALLOWED_IMAGE_EXTENSIONS:
        raise ValidationError(
            {"media_file": "Unsupported image extension. Allowed: .jpg, .jpeg, .png, .webp."}
        )

    # Verify binary image integrity using Pillow (never trust file extension or client Content-Type)
    try:
        uploaded_file.seek(0)
        with Image.open(uploaded_file) as img:
            img.verify()

        uploaded_file.seek(0)
        with Image.open(uploaded_file) as img:
            detected_format = (img.format or "").upper()
            width, height = img.size
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
        raise ValidationError(
            {"media_file": "Invalid or corrupted image file."}
        ) from exc
    finally:
        uploaded_file.seek(0)

    if detected_format not in IMAGE_FORMAT_MAP:
        raise ValidationError(
            {"media_file": "Unsupported image format. Only JPEG, PNG, and WEBP images are allowed."}
        )

    if width <= 0 or height <= 0 or width > 10000 or height > 10000:
        raise ValidationError({"media_file": "Image dimensions are invalid."})

    mime_type, canonical_ext = IMAGE_FORMAT_MAP[detected_format]
    # Replace user-supplied filename with a random UUID name for safe storage
    uploaded_file.name = f"{uuid.uuid4().hex}{canonical_ext}"

    return {
        "mime_type": mime_type,
        "file_size": int(uploaded_file.size),
        "width": int(width),
        "height": int(height),
    }


def validate_and_prepare_video(uploaded_file) -> dict:
    if not uploaded_file:
        raise ValidationError({"media_file": "A video file is required for a video status."})

    if uploaded_file.size <= 0:
        raise ValidationError({"media_file": "Uploaded video file is empty."})

    if uploaded_file.size > MAX_VIDEO_SIZE_BYTES:
        raise ValidationError({"media_file": "Video size cannot exceed 50 MB."})

    _, ext = os.path.splitext(uploaded_file.name or "")
    ext_lower = ext.lower()
    if ext_lower not in ALLOWED_VIDEO_EXTENSIONS:
        raise ValidationError(
            {"media_file": "Unsupported video extension. Allowed: .mp4, .mov, .m4v, .webm."}
        )

    uploaded_file.seek(0)
    header = uploaded_file.read(64)
    uploaded_file.seek(0)

    if len(header) < 12:
        raise ValidationError({"media_file": "Invalid or truncated video file."})

    detected_mime = None
    canonical_ext = None

    # Check ISO Base Media File Format (MP4 / MOV / M4V): [4-byte box size][b'ftyp'][4-byte major brand]
    if header[4:8] == b"ftyp":
        box_size = int.from_bytes(header[0:4], byteorder="big")
        major_brand = header[8:12]
        if box_size >= 16 and major_brand in ISO_BMFF_BRANDS:
            if major_brand == b"qt  " or ext_lower == ".mov":
                detected_mime = "video/quicktime"
                canonical_ext = ".mov"
            else:
                detected_mime = "video/mp4"
                canonical_ext = ".mp4"

    # Check WebM / Matroska EBML header: 0x1A45DFA3 + 'webm' doctype
    elif header[:4] == b"\x1a\x45\xdf\xa3" and b"webm" in header.lower():
        detected_mime = "video/webm"
        canonical_ext = ".webm"

    if not detected_mime or not canonical_ext:
        raise ValidationError(
            {"media_file": "Invalid video container. Only valid MP4, MOV, and WebM videos are allowed."}
        )

    uploaded_file.name = f"{uuid.uuid4().hex}{canonical_ext}"

    return {
        "mime_type": detected_mime,
        "file_size": int(uploaded_file.size),
    }
