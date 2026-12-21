import unittest
from unittest.mock import patch

from django.core.cache.backends.locmem import LocMemCache
from django.test import RequestFactory, SimpleTestCase, override_settings

from core.csp import _client_ip, _rate_limited


class CspReportRateLimitTests(SimpleTestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.cache = LocMemCache("csp-rate-limit-tests", {})
        self.cache.clear()

    @override_settings(TRUSTED_PROXY_IPS=("172.30.0.10",))
    def test_uses_forwarded_ip_only_from_trusted_nginx_peer(self):
        request = self.factory.post(
            "/csp-report/",
            HTTP_X_FORWARDED_FOR="198.51.100.24, 10.0.0.8",
        )
        request.META["REMOTE_ADDR"] = "172.30.0.10"
        self.assertEqual(_client_ip(request), "198.51.100.24")

    @override_settings(TRUSTED_PROXY_IPS=("172.30.0.10",))
    def test_ignores_forwarded_ip_from_untrusted_peer(self):
        request = self.factory.post(
            "/csp-report/",
            HTTP_X_FORWARDED_FOR="198.51.100.24",
        )
        request.META["REMOTE_ADDR"] = "203.0.113.10"
        self.assertEqual(_client_ip(request), "203.0.113.10")

    @override_settings(TRUSTED_PROXY_IPS=("172.30.0.10",))
    def test_limits_each_client_without_blocking_another_client(self):
        request_a = self.factory.post(
            "/csp-report/",
            HTTP_X_FORWARDED_FOR="198.51.100.24",
        )
        request_a.META["REMOTE_ADDR"] = "172.30.0.10"
        request_b = self.factory.post(
            "/csp-report/",
            HTTP_X_FORWARDED_FOR="198.51.100.25",
        )
        request_b.META["REMOTE_ADDR"] = "172.30.0.10"

        with patch("core.csp.cache", self.cache):
            for _ in range(30):
                self.assertFalse(_rate_limited(request_a))
            self.assertTrue(_rate_limited(request_a))
            self.assertFalse(_rate_limited(request_b))

    @override_settings(TRUSTED_PROXY_IPS=("172.30.0.10",))
    def test_fails_closed_when_rate_limit_cache_is_unavailable(self):
        request = self.factory.post("/csp-report/")
        request.META["REMOTE_ADDR"] = "172.30.0.10"
        class UnavailableCache:
            def add(self, *args, **kwargs):
                raise RuntimeError("cache unavailable")

            def incr(self, *args, **kwargs):
                raise RuntimeError("cache unavailable")

        with patch("core.csp.cache", UnavailableCache()):
            self.assertTrue(_rate_limited(request))


if __name__ == "__main__":
    unittest.main()
