import hashlib
import ipaddress
import json
import logging
import re
import time
from urllib.parse import urlsplit

from django.conf import settings
from django.core.cache import cache
from django.core.exceptions import RequestDataTooBig
from django.http import HttpResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

logger = logging.getLogger(__name__)

MAX_CSP_REPORT_BYTES = 16 * 1024
MAX_CSP_REPORTS_PER_MINUTE = 120
MAX_CSP_REPORTS_PER_IP_PER_MINUTE = 30
CSP_REPORT_ONLY_POLICY = (
    "default-src 'self'; base-uri 'self'; object-src 'none'; "
    "frame-ancestors 'self'; form-action 'self'; "
    "script-src 'self' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://maps.yastatic.net https://mc.yandex.ru; "
    "script-src-attr 'none'; "
    "style-src 'self' https://fonts.googleapis.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://maps.yastatic.net; "
    "style-src-attr 'none'; "
    "font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com data:; "
    "img-src 'self' data: blob: https://core-renderer-tiles.maps.yandex.ru https://mc.yandex.com; "
    "connect-src 'self' https://maps.yastatic.net https://static-mon.yandex.net "
    "https://core-renderer-tiles.maps.yandex.ru https://mc.yandex.com; "
    "frame-src 'self' https://yandex.ru https://*.yandex.ru; "
    "media-src 'self' data: blob:; worker-src 'self' blob:; "
    "manifest-src 'self'; report-uri /csp-report/; report-to csp-endpoint"
)


class ContentSecurityPolicyReportOnlyMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        if getattr(settings, "CSP_REPORT_ONLY_ENABLED", False):
            response["Content-Security-Policy-Report-Only"] = CSP_REPORT_ONLY_POLICY
            response["Reporting-Endpoints"] = 'csp-endpoint="/csp-report/"'
        return response


def _safe_origin(value):
    if not isinstance(value, str) or not value:
        return "unknown"
    value = value.strip()
    if value in {"inline", "eval", "self", "data", "wasm-eval"}:
        return value
    if value.startswith("/"):
        return "self"

    try:
        parsed = urlsplit(value)
        if parsed.scheme in {"http", "https"} and parsed.hostname:
            return f"{parsed.scheme}://{parsed.hostname.lower()}"
        return parsed.scheme or "unknown"
    except ValueError:
        return "unknown"


def _safe_directive(value):
    if not isinstance(value, str):
        return "unknown"
    directive = re.sub(r"[^a-z0-9-]", "", value.lower())[:80]
    return directive or "unknown"


def _safe_line_number(value):
    try:
        number = int(value)
    except (TypeError, ValueError):
        return "unknown"
    return str(number) if 0 <= number <= 1_000_000_000 else "unknown"


def _client_ip(request):
    remote_addr = request.META.get("REMOTE_ADDR", "").strip()
    try:
        peer_ip = ipaddress.ip_address(remote_addr)
    except ValueError:
        return "unknown"

    trusted_proxy_ips = set(getattr(settings, "TRUSTED_PROXY_IPS", ()))
    if str(peer_ip) in trusted_proxy_ips:
        forwarded_for = request.META.get("HTTP_X_FORWARDED_FOR", "")
        candidate = forwarded_for.split(",", 1)[0].strip()
        if candidate:
            try:
                return str(ipaddress.ip_address(candidate))
            except ValueError:
                pass
    return str(peer_ip)


def _increment_rate(key):
    try:
        if cache.add(key, 1, timeout=120):
            return 1
        return cache.incr(key)
    except Exception:
        logger.warning("CSP report rate limiter unavailable; dropping report.", exc_info=True)
        return None


def _rate_limited(request):
    minute = int(time.time() // 60)
    client_ip = _client_ip(request)
    client_hash = hashlib.sha256(client_ip.encode("utf-8")).hexdigest()[:20]
    global_count = _increment_rate(f"csp-report-rate:global:{minute}")
    client_count = _increment_rate(f"csp-report-rate:client:{minute}:{client_hash}")
    if global_count is None or client_count is None:
        return True
    return (
        global_count > MAX_CSP_REPORTS_PER_MINUTE
        or client_count > MAX_CSP_REPORTS_PER_IP_PER_MINUTE
    )


def _report_records(payload):
    if isinstance(payload, list):
        return payload[:10]
    if not isinstance(payload, dict):
        return []
    if isinstance(payload.get("csp-report"), dict):
        return [payload["csp-report"]]
    if isinstance(payload.get("body"), dict):
        return [payload["body"]]
    return [payload]


@csrf_exempt
@require_POST
def csp_report(request):
    if not getattr(settings, "CSP_REPORT_ONLY_ENABLED", False):
        return HttpResponse(status=404)

    content_length = request.META.get("CONTENT_LENGTH", "")
    if content_length:
        try:
            if int(content_length) > MAX_CSP_REPORT_BYTES:
                return HttpResponse(status=413)
        except ValueError:
            return HttpResponse(status=400)

    if request.content_type not in {
        "application/csp-report",
        "application/reports+json",
        "application/json",
    }:
        return HttpResponse(status=415)

    try:
        body = request.body
    except RequestDataTooBig:
        return HttpResponse(status=413)
    if len(body) > MAX_CSP_REPORT_BYTES:
        return HttpResponse(status=413)

    if _rate_limited(request):
        return HttpResponse(status=204)

    try:
        payload = json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return HttpResponse(status=204)

    for record in _report_records(payload):
        if not isinstance(record, dict):
            continue
        report = record.get("body", record)
        if not isinstance(report, dict):
            continue

        directive = _safe_directive(
            report.get("effective-directive")
            or report.get("effectiveDirective")
            or report.get("violated-directive")
        )
        blocked_origin = _safe_origin(
            report.get("blocked-uri")
            or report.get("blockedURL")
            or report.get("blocked_url")
        )
        source_origin = _safe_origin(
            report.get("source-file")
            or report.get("sourceFile")
            or report.get("documentURL")
        )
        disposition = report.get("disposition")
        if not isinstance(disposition, str) or disposition not in {"report", "enforce"}:
            disposition = "unknown"
        line_number = _safe_line_number(
            report.get("line-number") or report.get("lineNumber")
        )

        logger.warning(
            "CSP violation: directive=%s blocked_origin=%s source_origin=%s "
            "disposition=%s line=%s",
            directive,
            blocked_origin,
            source_origin,
            disposition,
            line_number,
        )

    return HttpResponse(status=204)
