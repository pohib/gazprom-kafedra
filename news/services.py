import logging
import os
import re
from datetime import UTC, datetime

import requests
from django.core.cache import cache
from django.db import transaction

from .models import News, NewsImage, is_safe_image_url

logger = logging.getLogger(__name__)
VK_ACCESS_TOKEN = os.getenv("VK_ACCESS_TOKEN", "").strip()
VK_GROUP_ID = os.getenv("VK_GROUP_ID", "").strip()
VK_API_VERSION = os.getenv("VK_API_VERSION", "5.131").strip()

MAX_NEWS_TITLE_LENGTH = 180
MAX_NEWS_BODY_LENGTH = 20_000
MAX_NEWS_IMAGES = 10
MAX_VK_VIEWS = 2_147_483_647
EVENTS_CACHE_KEY = "events_page_data_v4"


def normalize_vk_post(post):
    """Normalize one original VK wall post and bound untrusted upstream fields."""
    if not isinstance(post, dict) or post.get("copy_history"):
        return None

    post_id = post.get("id")
    if isinstance(post_id, bool) or not isinstance(post_id, (int, str)):
        return None
    source_id = str(post_id).strip()
    if not source_id.isdigit() or len(source_id) > 100:
        return None

    raw_body = post.get("text")
    if not isinstance(raw_body, str):
        return None
    body = raw_body.strip()[:MAX_NEWS_BODY_LENGTH]
    if not body:
        return None

    first_line = next((line.strip() for line in body.splitlines() if line.strip()), "")
    title = re.split(r"(?<=[.!?])\\s+", first_line, maxsplit=1)[0].strip()
    if len(title) > MAX_NEWS_TITLE_LENGTH:
        title = title[: MAX_NEWS_TITLE_LENGTH - 1].rstrip() + "…"

    try:
        post_date = int(post["date"]) if post.get("date") is not None else None
    except (TypeError, ValueError, OverflowError):
        post_date = None

    views = post.get("views")
    try:
        view_count = (
            min(MAX_VK_VIEWS, max(0, int(views.get("count", 0))))
            if isinstance(views, dict)
            else 0
        )
    except (TypeError, ValueError, OverflowError):
        view_count = 0

    images = []
    attachments = post.get("attachments")
    if isinstance(attachments, list):
        for attachment in attachments:
            if len(images) >= MAX_NEWS_IMAGES:
                break
            if not isinstance(attachment, dict) or attachment.get("type") != "photo":
                continue
            photo = attachment.get("photo")
            if not isinstance(photo, dict):
                continue
            raw_sizes = photo.get("sizes")
            if not isinstance(raw_sizes, list):
                continue

            sizes = []
            for size in raw_sizes:
                if not isinstance(size, dict):
                    continue
                image_url = size.get("url")
                if not isinstance(image_url, str) or len(image_url) > 500:
                    continue
                if not is_safe_image_url(image_url):
                    continue
                sizes.append(size)

            if not sizes:
                continue

            def image_area(size):
                try:
                    width = max(0, int(size.get("width") or 0))
                    height = max(0, int(size.get("height") or 0))
                    return width * height
                except (TypeError, ValueError, OverflowError):
                    return 0

            largest = max(sizes, key=image_area)
            image_url = largest["url"]
            if image_url not in images:
                images.append(image_url)

    return {
        "source_id": source_id,
        "title": title or first_line or body,
        "body": body,
        "date": post_date,
        "views": view_count,
        "images": images,
    }


def sync_vk_news():
    """Fetch VK content from the isolated worker and persist normalized posts."""
    if not VK_ACCESS_TOKEN or not VK_GROUP_ID:
        logger.info("VK synchronization is disabled because credentials are not configured.")
        return 0

    try:
        response = requests.get(
            "https://api.vk.com/method/wall.get",
            params={
                "owner_id": f"-{VK_GROUP_ID}",
                "count": 100,
                "access_token": VK_ACCESS_TOKEN,
                "v": VK_API_VERSION,
            },
            timeout=(3, 10),
            allow_redirects=False,
        )
        if getattr(response, "is_redirect", False) is True:
            raise ValueError("VK API unexpectedly returned a redirect")
        response.raise_for_status()
        payload = response.json()
        if (
            not isinstance(payload, dict)
            or not isinstance(payload.get("response"), dict)
            or not isinstance(payload["response"].get("items"), list)
            or not payload["response"]["items"]
        ):
            raise ValueError("VK API returned an empty or invalid wall response")
    except (requests.RequestException, ValueError):
        # Do not log request URLs or exception strings: the URL contains the API token.
        logger.warning("VK wall request failed; the stored news feed remains available.")
        return 0

    synced = 0
    for raw_post in payload["response"]["items"][:100]:
        post = normalize_vk_post(raw_post)
        if post is None:
            continue

        with transaction.atomic():
            news_obj, _ = News.objects.get_or_create(source_id=post["source_id"])
            if not news_obj.is_published:
                continue

            if not news_obj.is_title_edited:
                news_obj.title = post["title"]
            if not news_obj.is_body_edited:
                news_obj.body = post["body"]
            if post["date"] is not None:
                try:
                    news_obj.date = datetime.fromtimestamp(post["date"], tz=UTC)
                except (OverflowError, OSError, ValueError):
                    logger.warning("VK post has an invalid publication timestamp; keeping stored date.")
            news_obj.views = post["views"]
            news_obj.save()

            if not news_obj.is_images_edited:
                existing_images = list(news_obj.images.all())
                existing_urls = [image.image_url for image in existing_images]
                if existing_urls != post["images"]:
                    old_positions = {
                        image.image_url: image.crop_position
                        for image in existing_images
                    }
                    news_obj.images.all().delete()
                    NewsImage.objects.bulk_create([
                        NewsImage(
                            news=news_obj,
                            image_url=image_url,
                            crop_position=old_positions.get(image_url, "center"),
                        )
                        for image_url in post["images"]
                    ])
        synced += 1

    if synced:
        cache.delete(EVENTS_CACHE_KEY)
    return synced
