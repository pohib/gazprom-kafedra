from django.utils.deprecation import MiddlewareMixin
from django.utils import timezone
from datetime import timedelta
from .models import Visit
from .geoip_utils import get_location_from_ip
from django.conf import settings
import logging
from django.http import HttpResponseForbidden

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
            logger.info(f"👤 Новый посетитель: {ip} → {city}, {country}")
            Visit.objects.create(
                ip_address=ip,
                city=city,
                country=country,
                session_key=session_key,
                user_agent=request.META.get('HTTP_USER_AGENT', '')[:500]
            )
        else:
            logger.debug(f"👁️  Повторный визит: {ip}")

    def get_client_ip(self, request):
        x_forwarded_for = request.META.get('HTTP_X_FORWARDED_FOR')
        if x_forwarded_for:
            ip = x_forwarded_for.split(',')[0]
        else:
            ip = request.META.get('REMOTE_ADDR')
        return ip.strip()
class BlockBotsInAdminMiddleware(MiddlewareMixin):
    def process_request(self, request):
        admin_path = f"/{(settings.ADMIN_URL or 'admin/').strip('/')}/"
        if request.path.startswith(admin_path):
            user_agent = request.META.get('HTTP_USER_AGENT', '').lower()
            bot_patterns = ['googlebot', 'bingbot', 'yandexbot', 'slurp']
            if any(bot in user_agent for bot in bot_patterns):
                return HttpResponseForbidden()