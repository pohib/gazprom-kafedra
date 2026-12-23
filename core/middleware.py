import datetime
import ipaddress
import logging

from django.conf import settings
from django.utils import timezone
from django.utils.deprecation import MiddlewareMixin

from .geoip_utils import get_location_from_ip
from .models import Visit

logger = logging.getLogger(__name__)


class UniqueVisitMiddleware(MiddlewareMixin):
    CACHE_TIME = datetime.timedelta(minutes=30)

    def process_request(self, request):
        admin_path = f"/{(settings.ADMIN_URL or 'admin/').strip('/')}/"
        exclude_paths = (admin_path, "/static/", "/media/", "/healthz/", "/csp-report/")
        if any(request.path.startswith(ex) for ex in exclude_paths):
            return

        ip = self.get_client_ip(request)
        now = timezone.now()

        recent_visit = Visit.objects.filter(
            ip_address=ip,
            created_at__gte=now - self.CACHE_TIME,
        ).exists()

        if not recent_visit:
            city, country = get_location_from_ip(ip)
            logger.info("New visit recorded.")
            Visit.objects.create(
                ip_address=ip,
                city=city,
                country=country,
                user_agent=request.META.get("HTTP_USER_AGENT", "")[:500],
            )
        else:
            logger.debug("Repeat visitor within the aggregation window.")

    def get_client_ip(self, request):
        remote_addr = request.META.get("REMOTE_ADDR", "").strip()
        try:
            peer_ip = ipaddress.ip_address(remote_addr)
        except ValueError:
            return "0.0.0.0"

        # Only the configured reverse-proxy peers may supply X-Forwarded-For.
        trusted_proxy_ips = set(getattr(settings, "TRUSTED_PROXY_IPS", ("127.0.0.1", "::1")))
        if str(peer_ip) in trusted_proxy_ips:
            forwarded_for = request.META.get("HTTP_X_FORWARDED_FOR", "")
            candidate = forwarded_for.split(",", 1)[0].strip()
            if candidate:
                try:
                    return str(ipaddress.ip_address(candidate))
                except ValueError:
                    pass

        return str(peer_ip)



class AdminLoginSecurityHeadersMiddleware:
    """Prevent indexing, caching, and referrer leakage from the admin login page."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        login_path = f"/{(settings.ADMIN_URL or 'admin/').strip('/')}/login"
        if request.path.rstrip("/") == login_path:
            response["Cache-Control"] = "private, no-store, no-cache, max-age=0, must-revalidate"
            response["Pragma"] = "no-cache"
            response["X-Robots-Tag"] = "noindex, nofollow, noarchive"
            response["Referrer-Policy"] = "strict-origin-when-cross-origin"
        return response
