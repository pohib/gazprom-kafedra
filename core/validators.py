from django.core.exceptions import ValidationError
from PIL import Image, UnidentifiedImageError

MAX_UPLOAD_SIZE = 10 * 1024 * 1024
MAX_IMAGE_PIXELS = 40_000_000


def validate_uploaded_image(uploaded_file):
    """Reject malformed, oversized, or excessively large uploaded images."""
    if uploaded_file.size > MAX_UPLOAD_SIZE:
        raise ValidationError("Размер изображения не должен превышать 10 МиБ.")

    try:
        with Image.open(uploaded_file) as image:
            if image.width * image.height > MAX_IMAGE_PIXELS:
                raise ValidationError(
                    "Изображение не должно превышать 40 мегапикселей."
                )
            image.verify()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as exc:
        raise ValidationError("Загрузите корректный файл изображения.") from exc
    finally:
        if hasattr(uploaded_file, "seek"):
            uploaded_file.seek(0)
