import random
from calendar import monthrange

from django.core.cache import cache
from django.core.paginator import Paginator
from django.db.models import Count
from django.http import Http404
from django.shortcuts import get_object_or_404, render
from django.utils import timezone

from .models import Event, News, NewsSettings

EVENTS_CACHE_KEY = "events_page_data_v4"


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
    cache.set(EVENTS_CACHE_KEY, fallback_data, cache_timeout)
    return _render_news_page(request, fallback_data)


def events(request):
    cached_data = cache.get(EVENTS_CACHE_KEY)
    if cached_data is not None:
        return _render_news_page(request, cached_data)

    settings = NewsSettings.objects.first()
    configured_count = settings.news_count if settings else 6
    news_count = min(100, max(1, configured_count))
    return _render_fallback_news(request, news_count, cache_timeout=900)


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

    # The calendar always displays one selected month. Keep the event list
    # aligned with that same month even on the year-only and default routes.
    events = all_events.filter(
        event_date_start__year=selected_year,
        event_date_start__month=selected_month,
    ).order_by('event_date_start', 'id')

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