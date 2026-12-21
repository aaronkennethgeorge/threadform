"""Upload validation and image normalisation."""

from __future__ import annotations

import io
from dataclasses import dataclass

from PIL import Image, UnidentifiedImageError

from app.errors import ValidationError

MAX_UPLOAD_BYTES = 5 * 1024 * 1024
ALLOWED_FORMATS = {"PNG": ("image/png", "png"), "JPEG": ("image/jpeg", "jpg"), "WEBP": ("image/webp", "webp")}
ALLOWED_MIME_TYPES = {mime for mime, _ in ALLOWED_FORMATS.values()}
MAX_PIXELS = 40_000_000  # guard against decompression bombs
MAX_PANEL_DIMENSION = 1024


@dataclass
class UploadInfo:
    mime_type: str
    extension: str
    width: int
    height: int
    size: int


def validate_image_bytes(data: bytes, *, declared_type: str | None, max_bytes: int = MAX_UPLOAD_BYTES) -> UploadInfo:
    if not data:
        raise ValidationError("The uploaded file is empty.", code="empty_file")
    if len(data) > max_bytes:
        limit_mb = max_bytes / (1024 * 1024)
        raise ValidationError(f"That image is larger than {limit_mb:g} MB. Choose a smaller file.", code="file_too_large")
    if declared_type and declared_type not in ALLOWED_MIME_TYPES and declared_type != "application/octet-stream":
        raise ValidationError("That file type is not supported. Use a PNG, JPG or WEBP image.", code="unsupported_type")

    try:
        with Image.open(io.BytesIO(data)) as image:
            image_format = (image.format or "").upper()
            width, height = image.size
            if image_format not in ALLOWED_FORMATS:
                raise ValidationError(
                    "That file type is not supported. Use a PNG, JPG or WEBP image.", code="unsupported_type"
                )
            if width * height > MAX_PIXELS:
                raise ValidationError("That image has too many pixels. Resize it and try again.", code="image_too_large")
            if width < 32 or height < 32:
                raise ValidationError("That image is too small to read. Use an image at least 32 px wide.", code="image_too_small")
            image.verify()
    except ValidationError:
        raise
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise ValidationError("That file is not a readable PNG, JPG or WEBP image.", code="invalid_image") from exc

    mime_type, extension = ALLOWED_FORMATS[image_format]
    return UploadInfo(mime_type=mime_type, extension=extension, width=width, height=height, size=len(data))


def normalise_panel_image(data: bytes) -> tuple[bytes, str]:
    """Re-encode generated artwork as a right-sized RGB JPEG texture."""
    try:
        with Image.open(io.BytesIO(data)) as image:
            converted = image.convert("RGB")
            converted.thumbnail((MAX_PANEL_DIMENSION, MAX_PANEL_DIMENSION), Image.Resampling.LANCZOS)
            buffer = io.BytesIO()
            converted.save(buffer, format="JPEG", quality=90, optimize=True)
            return buffer.getvalue(), "image/jpeg"
    except Exception as exc:  # noqa: BLE001
        raise ValidationError("The generated artwork could not be decoded as an image.", code="bad_artwork") from exc
