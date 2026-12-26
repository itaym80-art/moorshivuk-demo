"""Photo intake: decode, auto-rotate, downscale and re-encode as JPEG.
Re-encoding strips all metadata (EXIF incl. GPS) and rejects anything that is not a real image."""

import io
from dataclasses import dataclass

from PIL import Image, ImageOps, UnidentifiedImageError

# Decompression-bomb guard: refuse absurd pixel counts before decoding
Image.MAX_IMAGE_PIXELS = 60_000_000

ACCEPTED_FORMATS = {"JPEG", "PNG", "WEBP", "HEIF", "MPO", "BMP"}


class InvalidPhotoError(ValueError):
    pass


@dataclass(frozen=True)
class ProcessedPhoto:
    data: bytes
    width: int
    height: int
    content_type: str = "image/jpeg"


def process_photo(raw: bytes, max_side: int) -> ProcessedPhoto:
    try:
        with Image.open(io.BytesIO(raw)) as img:
            if img.format not in ACCEPTED_FORMATS:
                raise InvalidPhotoError("סוג הקובץ אינו נתמך. יש לצרף תמונה (JPG / PNG / WEBP).")
            img.load()
            image = ImageOps.exif_transpose(img) or img
            if image.mode not in ("RGB", "L"):
                background = Image.new("RGB", image.size, "white")
                rgba = image.convert("RGBA")
                background.paste(rgba, mask=rgba.split()[-1])
                image = background
            image.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            image.convert("RGB").save(out, format="JPEG", quality=82, optimize=True, progressive=True)
            return ProcessedPhoto(data=out.getvalue(), width=image.width, height=image.height)
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError) as exc:
        raise InvalidPhotoError("הקובץ אינו תמונה תקינה.") from exc
