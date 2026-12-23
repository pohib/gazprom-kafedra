from pathlib import Path

from django.core.exceptions import ValidationError
from PIL import Image, UnidentifiedImageError

MAX_UPLOAD_SIZE = 10 * 1024 * 1024
MAX_IMAGE_PIXELS = 40_000_000
MAX_IMAGE_FRAMES = 100
MAX_TOTAL_IMAGE_PIXELS = 80_000_000
ALLOWED_IMAGE_EXTENSIONS = {
    "JPEG": {".jpg", ".jpeg"},
    "PNG": {".png"},
    "GIF": {".gif"},
    "WEBP": {".webp"},
    "BMP": {".bmp"},
}


def validate_uploaded_image(uploaded_file):
    """Reject malformed, oversized, or excessively large uploaded images."""
    if uploaded_file.size > MAX_UPLOAD_SIZE:
        raise ValidationError("Размер изображения не должен превышать 10 МиБ.")

    try:
        with Image.open(uploaded_file) as image:
            allowed_extensions = ALLOWED_IMAGE_EXTENSIONS.get(image.format, set())
            extension = Path(getattr(uploaded_file, "name", "")).suffix.lower()
            if extension not in allowed_extensions:
                raise ValidationError(
                    "Расширение файла должно соответствовать формату изображения."
                )
            frame_count = getattr(image, "n_frames", 1)
            if frame_count > MAX_IMAGE_FRAMES:
                raise ValidationError(
                    f"Изображение не должно содержать более {MAX_IMAGE_FRAMES} кадров."
                )
            frame_pixels = image.width * image.height
            if frame_pixels > MAX_IMAGE_PIXELS:
                raise ValidationError(
                    "Изображение не должно превышать 40 мегапикселей на кадр."
                )
            if frame_pixels * frame_count > MAX_TOTAL_IMAGE_PIXELS:
                raise ValidationError(
                    "Общий объём изображения не должен превышать 80 мегапикселей."
                )
            image.verify()
    except (UnidentifiedImageError, OSError, ValueError, EOFError, Image.DecompressionBombError) as exc:
        raise ValidationError("Загрузите корректный файл изображения.") from exc
    finally:
        if hasattr(uploaded_file, "seek"):
            uploaded_file.seek(0)
