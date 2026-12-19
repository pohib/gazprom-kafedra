import logging
import os
import random
import re
from calendar import monthrange
from datetime import UTC, datetime

import requests
from django.core.cache import cache
from django.core.paginator import Paginator
from django.db import transaction
from django.db.models import Count
from django.http import Http404
from django.shortcuts import get_object_or_404, render
from django.utils import timezone

from .models import Event, News, NewsImage, NewsSettings, is_safe_image_url

VK_ACCESS_TOKEN = os.getenv('VK_ACCESS_TOKEN', '').strip()
VK_GROUP_ID = os.getenv('VK_GROUP_ID', '').strip()
VK_API_VERSION = os.getenv('VK_API_VERSION', '5.131')

logger = logging.getLogger(__name__)

MAX_NEWS_TITLE_LENGTH = 180


def normalize_vk_post(post):
    """Normalize one original VK wall post; ignore reposts and empty entries."""
    if not isinstance(post, dict) or post.get("copy_history"):
        return None

    post_id = post.get("id")
    body = str(post.get("text") or "").strip()
    if not post_id or not body:
        return None

    first_line = next((line.strip() for line in body.splitlines() if line.strip()), "")
    title = re.split(r"(?<=[.!?])\s+", first_line, maxsplit=1)[0].strip()
    if len(title) > MAX_NEWS_TITLE_LENGTH:
        title = title[: MAX_NEWS_TITLE_LENGTH - 1].rstrip() + "…"

    try:
        post_date = int(post["date"]) if post.get("date") is not None else None
    except (TypeError, ValueError, OverflowError):
        post_date = None

    views = post.get("views")
    try:
        view_count = max(0, int(views.get("count", 0))) if isinstance(views, dict) else 0
    except (TypeError, ValueError, OverflowError):
        view_count = 0

    images = []
    attachments = post.get("attachments")
    if isinstance(attachments, list):
        for attachment in attachments:
            if not isinstance(attachment, dict) or attachment.get("type") != "photo":
                continue
            photo = attachment.get("photo")
            if not isinstance(photo, dict):
                continue
            raw_sizes = photo.get("sizes")
            if not isinstance(raw_sizes, list):
                continue

            # Discard unsafe or malformed URLs before selecting the largest image.
            # Otherwise a javascript: URL with large dimensions can win max() and
            # cause a valid HTTPS fallback size to be lost.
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
        "source_id": str(post_id),
        "title": title or first_line or body,
        "body": body,
        "date": post_date,
        "views": view_count,
        "images": images,
    }


def _build_news_card_data(post):
    safe_images = [
        image for image in post.images.all()
        if image.safe_image_url
    ]
    card_image = safe_images[0] if safe_images else None
    return {
        "post": post,
        "card_image": card_image,
        "logo_choice": None if card_image else random.choice(["blue", "white"]),
    }


def _get_fallback_news(news_count):
    news_qs = (
        News.objects.filter(is_published=True)
        .exclude(source_id__regex=r"^-?\d+_-?\d+$")
        .prefetch_related("images")
        .order_by("-date")[:news_count]
    )
    return [_build_news_card_data(post) for post in news_qs]


def _build_news_modal_data(posts_extended):
    modal_data = []
    for item in posts_extended:
        post = item["post"]
        post_date = post.date
        if post_date and timezone.is_naive(post_date):
            post_date = timezone.make_aware(post_date, timezone.get_current_timezone())

        safe_images = []
        for image in post.images.all():
            image_url = image.safe_image_url
            if image_url:
                safe_images.append(image_url)

        modal_data.append(
            {
                "title": post.title or "",
                "body": post.body or "",
                "views": int(post.views or 0),
                "date": int(post_date.timestamp()) if post_date else None,
                "images": safe_images,
            }
        )
    return modal_data


def _render_news_page(request, posts_extended):
    return render(
        request,
        "events.html",
        {
            "posts_extended": posts_extended,
            "posts_data": _build_news_modal_data(posts_extended),
        },
    )


def _render_fallback_news(request, news_count, cache_timeout=60):
    fallback_data = _get_fallback_news(news_count)
    cache.set("events_page_data_v3", fallback_data, cache_timeout)
    return _render_news_page(request, fallback_data)


def events(request):
    cached_data = cache.get("events_page_data_v3")
    if cached_data is not None:
        return _render_news_page(request, cached_data)

    settings = NewsSettings.objects.first()
    news_count = max(1, settings.news_count if settings else 6)
    if not VK_ACCESS_TOKEN or not VK_GROUP_ID:
        return _render_fallback_news(request, news_count, cache_timeout=900)

    url = "https://api.vk.com/method/wall.get"
    params = {
        "owner_id": f"-{VK_GROUP_ID}",
        # Reposts are skipped, so read a full wall page to fill the public feed with originals.
        "count": 100,
        "access_token": VK_ACCESS_TOKEN,
        "v": VK_API_VERSION,
    }

    try:
        response = requests.get(url, params=params, timeout=10)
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
        # A failed upstream request must not be repeated by every anonymous page view.
        logger.warning("VK wall request failed; serving stored news.")
        return _render_fallback_news(request, news_count, cache_timeout=60)


    for raw_post in payload["response"]["items"]:
        post = normalize_vk_post(raw_post)
        if post is None:
            continue

        source_id = post["source_id"]
        with transaction.atomic():
            news_obj, _ = News.objects.get_or_create(source_id=source_id)

            # Keep editor changes and intentionally hidden posts intact.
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

            # Preserve editorial image selections; avoid rewriting unchanged lists.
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


    # Do not delete records merely because they are outside the latest VK page.
    # Older versions stored reposts with a composite "<wall_id>_<original_id>" ID;
    # hide those legacy rows from the feed without destroying editorial history.

    news_to_display = (
        News.objects.filter(is_published=True)
        .exclude(source_id__regex=r"^-?\d+_-?\d+$")
        .prefetch_related("images")
        .order_by("-date")[:news_count]
    )
    extended_posts = [_build_news_card_data(post) for post in news_to_display]
    cache.set("events_page_data_v3", extended_posts, 60 * 15)
    return _render_news_page(request, extended_posts)
def events_calendar(request, year=None, month=None, day=None):
    now = timezone.now()

    now_year = now.year
    min_year = now_year - 5
    max_year = now_year + 5
    
    selected_year = int(year) if year is not None else now.year
    selected_month = int(month) if month is not None else now.month
    selected_day = int(day) if day is not None else None

    years = list(range(min_year, max_year + 1))

    if selected_year < min_year or selected_year > max_year:
        raise Http404("Выбранный год недоступен")
    if not 1 <= selected_month <= 12:
        raise Http404("Выбранный месяц недоступен")

    days_in_month = monthrange(selected_year, selected_month)[1]
    if selected_day is not None and not 1 <= selected_day <= days_in_month:
        raise Http404("Выбранный день недоступен")

    current_year = selected_year

    all_events = Event.objects.filter(is_active=True)

    events = all_events.order_by('event_date_start')

    if year is not None:
        events = events.filter(event_date_start__year=selected_year)
    if month is not None:
        events = events.filter(event_date_start__month=selected_month)
    if day is not None:
        events = events.filter(event_date_start__day=selected_day)

    days = list(range(1, days_in_month + 1))
    months = list(range(1, 13))

    paginator = Paginator(events, 12)
    page_number = request.GET.get('page')
    events_page = paginator.get_page(page_number)

    months_with_events = set()
    if selected_year:
        months_with_events = set(
            all_events.filter(event_date_start__year=selected_year)
            .values_list('event_date_start__month', flat=True)
            .distinct()
        )

    days_with_events = set()
    if selected_year and selected_month:
        days_with_events = set(
            all_events.filter(
                event_date_start__year=selected_year,
                event_date_start__month=selected_month
            )
            .values_list('event_date_start__day', flat=True)
            .distinct()
        )
    
    
    context = {
        'events': events_page,
        'years': years,
        'months': months,
        'days': days,
        'months_with_events': months_with_events,
        'days_with_events': days_with_events,
        
        'current_year': current_year,
        'selected_year': selected_year,
        'selected_month': selected_month,
        'selected_day': selected_day,
        
        'now': now,
        'current_month': now.month,
        'current_day': now.day,
    }
    
    days_with_events_count = {}
    if selected_year and selected_month:
        days_with_events_count = dict(
            all_events.filter(
                event_date_start__year=selected_year,
                event_date_start__month=selected_month,
            )
            .values("event_date_start__day")
            .annotate(event_count=Count("id"))
            .values_list("event_date_start__day", "event_count")
        )
    
    context.update({
        'days_with_events_count': days_with_events_count,
    })
    
    return render(request, 'events_calendar.html', context)

def event_detail(request, pk):
    event = get_object_or_404(Event, pk=pk, is_active=True)
    
    prev_event = (
        Event.objects.filter(
            is_active=True,
            event_date_start__lt=event.event_date_start
        )
        .order_by('-event_date_start')
        .first()
    )

    next_event = (
        Event.objects.filter(
            is_active=True,
            event_date_start__gt=event.event_date_start
        )
        .order_by('event_date_start')
        .first()
    )

    return render(
        request,
        'event_detail.html',
        {
            'event': event,
            'prev_event': prev_event,
            'next_event': next_event,
        },
    )