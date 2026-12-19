"""Small, testable helpers for normalizing VK wall posts."""

from __future__ import annotations

import re
from typing import Any

MAX_NEWS_TITLE_LENGTH = 180


def normalize_vk_post(post: dict[str, Any]) -> dict[str, Any] | None:
    """Return a clean original wall post, or None for reposts/empty entries."""
    # The event/news feed must contain only posts published by the group itself.
    if post.get("copy_history"):
        return None

    post_id = post.get("id")
    body = str(post.get("text") or "").strip()
    if not post_id or not body:
        return None

    first_line = next((line.strip() for line in body.splitlines() if line.strip()), "")
    title = re.split(r"(?<=[.!?])\\s+", first_line, maxsplit=1)[0].strip()
    if not title:
        title = first_line or body
    if len(title) > MAX_NEWS_TITLE_LENGTH:
        title = title[: MAX_NEWS_TITLE_LENGTH - 1].rstrip() + "…"

    images: list[str] = []
    for attachment in post.get("attachments") or []:
        if attachment.get("type") != "photo":
            continue
        photo = attachment.get("photo") or {}
        sizes = photo.get("sizes") or []
        valid_sizes = [
            size for size in sizes
            if isinstance(size, dict) and size.get("url")
        ]
        if not valid_sizes:
            continue
        largest = max(
            valid_sizes,
            key=lambda size: (size.get("width") or 0) * (size.get("height") or 0),
        )
        image_url = largest.get("url")
        if image_url and image_url not in images:
            images.append(image_url)

    return {
        "source_id": str(post_id),
        "title": title,
        "body": body,
        "date": post.get("date"),
        "views": (post.get("views") or {}).get("count", 0),
        "images": images,
    }
