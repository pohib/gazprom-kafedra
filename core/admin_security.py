import hashlib
import ipaddress
import logging
from typing import ClassVar

from django.conf import settings
from django.contrib.admin.forms import AdminAuthenticationForm
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.utils.translation import gettext_lazy as _

logger = logging.getLogger(__name__)


def get_admin_login_client_ip(request):
    """Resolve the client address only through explicitly trusted reverse proxies."""
    remote_addr = request.META.get("REMOTE_ADDR", "").strip()
    try:
        peer_ip = ipaddress.ip_address(remote_addr)
    except ValueError:
        return "0.0.0.0"

    trusted_proxy_ips = set()
    for address in getattr(settings, "TRUSTED_PROXY_IPS", ("127.0.0.1", "::1")):
        try:
            trusted_proxy_ips.add(str(ipaddress.ip_address(address)))
        except ValueError:
            continue

    if str(peer_ip) in trusted_proxy_ips:
        forwarded_for = request.META.get("HTTP_X_FORWARDED_FOR", "")
        candidate = forwarded_for.split(",", 1)[0].strip()
        if not candidate:
            candidate = request.META.get("HTTP_X_REAL_IP", "").strip()
        if candidate:
            try:
                return str(ipaddress.ip_address(candidate))
            except ValueError:
                pass

    return str(peer_ip)


def get_admin_login_cache_keys(request):
    address_digest = hashlib.sha256(
        get_admin_login_client_ip(request).encode("utf-8")
    ).hexdigest()
    return (
        f"admin-login:attempts:{address_digest}",
        f"admin-login:locked:{address_digest}",
    )


class RateLimitedAdminAuthenticationForm(AdminAuthenticationForm):
    """Shared-cache brute-force throttling for the Django administration login."""

    MAX_FAILED_ATTEMPTS = 5
    ATTEMPT_WINDOW_SECONDS = 15 * 60
    LOCKOUT_SECONDS = 15 * 60
    error_messages: ClassVar[dict] = {
        **AdminAuthenticationForm.error_messages,
        "invalid_login": _("Неверное имя пользователя или пароль."),
    }

    def __init__(self, request=None, *args, **kwargs):
        super().__init__(request, *args, **kwargs)
        self.fields["username"].widget.attrs.update(
            {"autocomplete": "username", "autocapitalize": "none", "spellcheck": "false"}
        )
        self.fields["password"].widget.attrs.update({"autocomplete": "current-password"})

    def clean(self):
        attempts_key, lock_key = get_admin_login_cache_keys(self.request)
        try:
            if cache.get(lock_key):
                raise ValidationError(self.error_messages["invalid_login"], code="invalid_login")
        except ValidationError:
            raise
        except Exception as exc:
            logger.exception("Admin login throttle cache is unavailable.")
            raise ValidationError(
                _("Вход временно недоступен. Повторите попытку позже."),
                code="temporarily_unavailable",
            ) from exc

        try:
            cleaned_data = super().clean()
        except ValidationError:
            try:
                self._record_failed_attempt(attempts_key, lock_key)
            except Exception as exc:
                logger.exception("Unable to record an administrative login failure.")
                raise ValidationError(
                    _("Вход временно недоступен. Повторите попытку позже."),
                    code="temporarily_unavailable",
                ) from exc
            raise

        try:
            cache.delete(attempts_key)
            cache.delete(lock_key)
        except Exception:
            logger.exception("Unable to clear administrative login throttle state.")
        return cleaned_data

    def _record_failed_attempt(self, attempts_key, lock_key):
        if cache.add(attempts_key, 1, timeout=self.ATTEMPT_WINDOW_SECONDS):
            attempts = 1
        else:
            try:
                attempts = cache.incr(attempts_key)
            except ValueError:
                cache.add(attempts_key, 1, timeout=self.ATTEMPT_WINDOW_SECONDS)
                attempts = 1

        if attempts >= self.MAX_FAILED_ATTEMPTS:
            cache.set(lock_key, True, timeout=self.LOCKOUT_SECONDS)
            cache.delete(attempts_key)
            logger.warning("Administrative login temporarily throttled after repeated failures.")
