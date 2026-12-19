import ipaddress
import logging
from datetime import timedelta

from django.conf import settings
from django.http import HttpResponseForbidden
from django.utils import timezone
from django.utils.deprecation import MiddlewareMixin

from .geoip_utils import get_location_from_ip
from .models import Visit


logger = logging.getLogger(__name__)


class UniqueVisitMiddleware(MiddlewareMixin):
    CACHE_TIME = timedelta(minutes=30)

    def process_request(self, request):
        admin_path = f"/{(settings.ADMIN_URL or 'admin/').strip('/')}/"
        exclude_paths = (admin_path, '/static/', '/media/')
        if any(request.path.startswith(ex) for ex in exclude_paths):
            return

        ip = self.get_client_ip(request)
        now = timezone.now()

        recent_visit = Visit.objects.filter(
            ip_address=ip,
            created_at__gte=now - self.CACHE_TIME
        ).exists()

        if not recent_visit:
            if not request.session.session_key:
                request.session.create()
            session_key = request.session.session_key
            city, country = get_location_from_ip(ip)
            logger.info("New visitor: %s -> %s, %s", ip, city, country)
            Visit.objects.create(
                ip_address=ip,
                city=city,
                country=country,
                session_key=session_key,
                user_agent=request.META.get('HTTP_USER_AGENT', '')[:500]
            )
        else:
            logger.debug("Repeat visit: %s", ip)

    def get_client_ip(self, request):
        remote_addr = request.META.get('REMOTE_ADDR', '').strip()
        try:
            peer_ip = ipaddress.ip_address(remote_addr)
        except ValueError:
            return '0.0.0.0'

        # Nginx connects to Gunicorn over loopback and overwrites X-Forwarded-For.
        # Ignore forwarded values from any other peer to prevent client spoofing.
        if peer_ip.is_loopback:
            forwarded_for = request.META.get('HTTP_X_FORWARDED_FOR', '')
            candidate = forwarded_for.split(',', 1)[0].strip()
            if candidate:
                try:
                    return str(ipaddress.ip_address(candidate))
                except ValueError:
                    pass

        return str(peer_ip)


class BlockBotsInAdminMiddleware(MiddlewareMixin):
    def process_request(self, request):
        admin_path = f"/{(settings.ADMIN_URL or 'admin/').strip('/')}/"
        if request.path.startswith(admin_path):
            user_agent = request.META.get('HTTP_USER_AGENT', '').lower()
            bot_patterns = ['googlebot', 'bingbot', 'yandexbot', 'slurp']
            if any(bot in user_agent for bot in bot_patterns):
                return HttpResponseForbidden()
