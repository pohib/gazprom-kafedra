from datetime import timedelta

from django.core.cache import cache
from django.db.models import Count, Q
from django.utils import timezone

from .models import Visit


def _calculate_site_stats():
    now = timezone.now()
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    week_start = today_start - timedelta(days=today_start.weekday())

    stats = Visit.objects.aggregate(
        total=Count("id"),
        today=Count("id", filter=Q(created_at__gte=today_start)),
        week=Count("id", filter=Q(created_at__gte=week_start)),
    )

    return {
        "admin_total_visits": stats["total"] or 0,
        "admin_today_visits": stats["today"] or 0,
        "admin_week_visits": stats["week"] or 0,
    }


def site_stats(request):
    # This context processor runs on every rendered page; avoid a table-wide
    # aggregate for every anonymous request while keeping counters near-live.
    return cache.get_or_set("site_stats_v1", _calculate_site_stats, timeout=60)
