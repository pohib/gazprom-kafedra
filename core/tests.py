import json
from datetime import timedelta
from io import BytesIO, StringIO
from unittest.mock import patch

from django.contrib.sessions.middleware import SessionMiddleware
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.template.loader import get_template
from django.test import RequestFactory, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone
from PIL import Image

from halloffame.models import Graduate

from .context_processors import site_stats
from .csp import MAX_CSP_REPORT_BYTES
from .middleware import UniqueVisitMiddleware
from .models import PlanEvent, Visit
from .validators import MAX_UPLOAD_SIZE, validate_uploaded_image


class UniqueVisitMiddlewareTests(TestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.session_middleware = SessionMiddleware(lambda request: None)
        self.middleware = UniqueVisitMiddleware(lambda request: None)

    @patch("core.middleware.get_location_from_ip", return_value=("Тюмень", "Россия"))
    def test_first_visit_does_not_create_or_store_a_session(self, get_location):
        request = self.factory.get("/", REMOTE_ADDR="203.0.113.10")
        self.session_middleware.process_request(request)

        self.middleware.process_request(request)

        visit = Visit.objects.get()
        self.assertEqual(visit.ip_address, "203.0.113.10")
        self.assertEqual(visit.city, "Тюмень")
        self.assertIsNone(request.session.session_key)
        self.assertIsNone(visit.session_key)
        get_location.assert_called_once_with("203.0.113.10")

    def test_forwarded_ip_is_ignored_for_untrusted_remote_peer(self):
        request = self.factory.get(
            "/",
            REMOTE_ADDR="203.0.113.12",
            HTTP_X_FORWARDED_FOR="198.51.100.99",
        )

        self.assertEqual(self.middleware.get_client_ip(request), "203.0.113.12")

    def test_forwarded_ip_is_used_for_loopback_proxy(self):
        request = self.factory.get(
            "/",
            REMOTE_ADDR="127.0.0.1",
            HTTP_X_FORWARDED_FOR="198.51.100.99, 203.0.113.12",
        )

        self.assertEqual(self.middleware.get_client_ip(request), "198.51.100.99")

    @override_settings(TRUSTED_PROXY_IPS=("172.30.0.10",))
    def test_forwarded_ip_is_used_for_compose_nginx_proxy(self):
        request = self.factory.get(
            "/",
            REMOTE_ADDR="172.30.0.10",
            HTTP_X_FORWARDED_FOR="198.51.100.77",
        )

        self.assertEqual(self.middleware.get_client_ip(request), "198.51.100.77")

    def test_invalid_forwarded_ip_falls_back_to_proxy_peer(self):
        request = self.factory.get(
            "/",
            REMOTE_ADDR="127.0.0.1",
            HTTP_X_FORWARDED_FOR="not-an-ip",
        )

        self.assertEqual(self.middleware.get_client_ip(request), "127.0.0.1")

    def test_health_check_requests_are_not_recorded(self):
        response = self.client.get("/healthz/", REMOTE_ADDR="203.0.113.15")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, b"ok\n")
        self.assertEqual(Visit.objects.count(), 0)

    @patch("core.middleware.get_location_from_ip")
    def test_static_requests_are_not_recorded(self, get_location):
        request = self.factory.get("/static/css/styles.css", REMOTE_ADDR="203.0.113.11")
        self.session_middleware.process_request(request)

        self.middleware.process_request(request)

        self.assertEqual(Visit.objects.count(), 0)
        get_location.assert_not_called()


@override_settings(SECURE_SSL_REDIRECT=False)
class PageTemplateSmokeTests(TestCase):
    def test_public_page_templates_compile(self):
        template_names = [
            "index.html",
            "plan.html",
            "partners.html",
            "enrollment.html",
            "events.html",
            "events_calendar.html",
            "event_detail.html",
            "achievements.html",
            "contact.html",
            "graduates.html",
        ]
        for template_name in template_names:
            with self.subTest(template=template_name):
                get_template(template_name)

    def test_plan_page_renders_safe_course_material_link(self):
        response = self.client.get(reverse("plan"))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'id="course-material-link"')
        self.assertNotContains(response, 'x-html="coursePO"')

    def test_enrollment_page_does_not_create_configuration_on_get(self):
        response = self.client.get(reverse("enrollment"))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(PlanEvent.objects.count(), 0)

    def test_graduates_empty_state_renders_the_full_editorial_composition(self):
        self.assertEqual(Graduate.objects.count(), 0)

        response = self.client.get(reverse("halloffame:graduates"))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.context["total_graduates"], 0)
        self.assertContains(response, 'class="empty-state"')
        self.assertContains(response, 'id="graduates-empty-title"')
        self.assertContains(response, 'class="empty-state-pillars"')
        self.assertContains(response, "Следующая история успеха может начаться здесь")
        self.assertNotContains(response, 'class="graduate-card"')


@override_settings(
    SECURE_SSL_REDIRECT=False,
    CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}},
)
class SiteStatsCacheTests(TestCase):
    def setUp(self):
        cache.clear()

    def test_site_stats_are_cached_between_page_requests(self):
        Visit.objects.create(ip_address="203.0.113.20", user_agent="test")
        first = site_stats(RequestFactory().get("/"))
        Visit.objects.create(ip_address="203.0.113.21", user_agent="test")
        second = site_stats(RequestFactory().get("/"))

        self.assertEqual(first["admin_total_visits"], 1)
        self.assertEqual(second["admin_total_visits"], 1)

        cache.clear()
        refreshed = site_stats(RequestFactory().get("/"))
        self.assertEqual(refreshed["admin_total_visits"], 2)



class VisitPrivacyRetentionTests(TestCase):
    def test_old_visit_identifiers_are_anonymized_after_seven_days(self):
        expired = Visit.objects.create(
            ip_address="203.0.113.30",
            user_agent="Old browser",
        )
        recent = Visit.objects.create(
            ip_address="203.0.113.31",
            user_agent="Recent browser",
        )
        Visit.objects.filter(pk=expired.pk).update(
            created_at=timezone.now() - timedelta(days=8)
        )
        Visit.objects.filter(pk=recent.pk).update(
            created_at=timezone.now() - timedelta(days=6)
        )

        output = StringIO()
        call_command("anonymize_old_visits", stdout=output)

        expired.refresh_from_db()
        recent.refresh_from_db()
        self.assertIsNone(expired.ip_address)
        self.assertEqual(expired.user_agent, "")
        self.assertIsNone(expired.session_key)
        self.assertEqual(recent.ip_address, "203.0.113.31")
        self.assertEqual(recent.user_agent, "Recent browser")
        self.assertEqual(Visit.objects.count(), 2)
        self.assertIn("1", output.getvalue())

    def test_visit_anonymization_is_idempotent(self):
        visit = Visit.objects.create(ip_address="203.0.113.32", user_agent="Old")
        Visit.objects.filter(pk=visit.pk).update(
            created_at=timezone.now() - timedelta(days=9)
        )

        call_command("anonymize_old_visits", stdout=StringIO())
        call_command("anonymize_old_visits", stdout=StringIO())

        visit.refresh_from_db()
        self.assertIsNone(visit.ip_address)
        self.assertEqual(visit.user_agent, "")



class UploadedImageValidationTests(TestCase):
    @staticmethod
    def make_png(size=(2, 2)):
        buffer = BytesIO()
        Image.new("RGB", size, color="white").save(buffer, format="PNG")
        return SimpleUploadedFile(
            "upload.png",
            buffer.getvalue(),
            content_type="image/png",
        )

    def test_valid_image_is_accepted(self):
        validate_uploaded_image(self.make_png())

    def test_non_image_upload_is_rejected(self):
        upload = SimpleUploadedFile(
            "not-an-image.png",
            b"this is not an image",
            content_type="image/png",
        )
        with self.assertRaises(ValidationError):
            validate_uploaded_image(upload)

    def test_image_with_html_extension_is_rejected(self):
        image = self.make_png()
        upload = SimpleUploadedFile(
            "payload.html",
            image.read(),
            content_type="text/html",
        )
        with self.assertRaises(ValidationError):
            validate_uploaded_image(upload)

    def test_image_with_mismatched_image_extension_is_rejected(self):
        image = self.make_png()
        upload = SimpleUploadedFile(
            "payload.jpg",
            image.read(),
            content_type="image/jpeg",
        )
        with self.assertRaises(ValidationError):
            validate_uploaded_image(upload)

    def test_signed_integer_tiff_upload_is_rejected(self):
        buffer = BytesIO()
        image = Image.new("I", (1, 1))
        image.putpixel((0, 0), -2147483648)
        image.save(buffer, format="TIFF")
        upload = SimpleUploadedFile(
            "crafted.tiff",
            buffer.getvalue(),
            content_type="image/tiff",
        )

        with self.assertRaises(ValidationError):
            validate_uploaded_image(upload)

    def test_oversized_file_is_rejected(self):
        upload = SimpleUploadedFile(
            "large.png",
            b"x" * (MAX_UPLOAD_SIZE + 1),
            content_type="image/png",
        )
        with self.assertRaises(ValidationError):
            validate_uploaded_image(upload)

    def test_image_with_too_many_pixels_is_rejected(self):
        upload = self.make_png(size=(3, 2))
        with (
            patch("core.validators.MAX_IMAGE_PIXELS", 5),
            self.assertRaises(ValidationError),
        ):
            validate_uploaded_image(upload)


    def test_animated_image_with_too_many_frames_is_rejected(self):
        buffer = BytesIO()
        frames = [Image.new("RGB", (1, 1), color=(i % 256, (i * 3) % 256, (i * 7) % 256)) for i in range(101)]
        frames[0].save(
            buffer,
            format="GIF",
            save_all=True,
            append_images=frames[1:],
            duration=10,
            loop=0,
        )
        upload = SimpleUploadedFile(
            "animated.gif",
            buffer.getvalue(),
            content_type="image/gif",
        )

        with self.assertRaisesRegex(ValidationError, "более 100 кадров"):
            validate_uploaded_image(upload)

    def test_animated_image_with_excessive_total_pixels_is_rejected(self):
        buffer = BytesIO()
        frames = [Image.new("RGB", (2, 2), color=(i * 100, i * 100, i * 100)) for i in range(2)]
        frames[0].save(
            buffer,
            format="GIF",
            save_all=True,
            append_images=frames[1:],
            duration=10,
            loop=0,
        )
        upload = SimpleUploadedFile(
            "animated.gif",
            buffer.getvalue(),
            content_type="image/gif",
        )

        with (
            patch("core.validators.MAX_TOTAL_IMAGE_PIXELS", 7),
            self.assertRaises(ValidationError),
        ):
            validate_uploaded_image(upload)

@override_settings(
    SECURE_SSL_REDIRECT=False,
    CSP_REPORT_ONLY_ENABLED=True,
    CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}},
)
class CSPReportOnlyTests(TestCase):
    def setUp(self):
        cache.clear()

    @override_settings(CSP_REPORT_ONLY_ENABLED=False)
    def test_report_only_header_is_disabled_by_default(self):
        response = self.client.get("/healthz/")

        self.assertEqual(response.status_code, 200)
        self.assertNotIn("Content-Security-Policy-Report-Only", response)
        self.assertNotIn("Reporting-Endpoints", response)

    @override_settings(CSP_REPORT_ONLY_ENABLED=True)
    def test_report_only_policy_is_added_when_enabled(self):
        response = self.client.get("/healthz/")

        self.assertIn("Content-Security-Policy-Report-Only", response)
        self.assertIn("script-src 'self'", response["Content-Security-Policy-Report-Only"])
        self.assertIn("report-uri /csp-report/", response["Content-Security-Policy-Report-Only"])
        self.assertIn("https://tile.openstreetmap.org", response["Content-Security-Policy-Report-Only"])
        self.assertNotIn("Content-Security-Policy", response)
        self.assertEqual(
            response["Reporting-Endpoints"],
            'csp-endpoint="/csp-report/"',
        )
        self.assertNotIn("'unsafe-inline'", response["Content-Security-Policy-Report-Only"])

    @override_settings(CSP_REPORT_ONLY_ENABLED=False)
    def test_report_collector_is_disabled_until_flag_is_enabled(self):
        response = self.client.post(
            reverse("csp-report"),
            data="{}",
            content_type="application/csp-report",
        )

        self.assertEqual(response.status_code, 404)
        self.assertEqual(Visit.objects.count(), 0)

    def test_legacy_report_logs_only_sanitized_origins(self):
        report = {
            "csp-report": {
                "effective-directive": "script-src-elem",
                "blocked-uri": "https://evil.example/private/script.js?token=secret",
                "source-file": "https://gazprom.example/page?session=secret",
                "disposition": "report",
                "line-number": 42,
            }
        }

        with self.assertLogs("core.csp", level="WARNING") as captured:
            response = self.client.post(
                reverse("csp-report"),
                data=json.dumps(report),
                content_type="application/csp-report",
                REMOTE_ADDR="203.0.113.50",
            )

        self.assertEqual(response.status_code, 204)
        log_line = captured.output[0]
        self.assertIn("directive=script-src-elem", log_line)
        self.assertIn("blocked_origin=https://evil.example", log_line)
        self.assertIn("source_origin=https://gazprom.example", log_line)
        self.assertNotIn("/private/script.js", log_line)
        self.assertNotIn("token=secret", log_line)
        self.assertNotIn("session=secret", log_line)
        self.assertEqual(Visit.objects.count(), 0)

    def test_reporting_api_array_is_accepted(self):
        report = [
            {
                "type": "csp-violation",
                "body": {
                    "effectiveDirective": "img-src",
                    "blockedURL": "https://images.example/path/image.png",
                    "disposition": "report",
                    "lineNumber": 7,
                },
            }
        ]

        with self.assertLogs("core.csp", level="WARNING") as captured:
            response = self.client.post(
                reverse("csp-report"),
                data=json.dumps(report),
                content_type="application/reports+json",
            )

        self.assertEqual(response.status_code, 204)
        self.assertIn("blocked_origin=https://images.example", captured.output[0])

    def test_malformed_field_types_are_safely_ignored(self):
        report = {
            "csp-report": {
                "effective-directive": ["not", "a", "string"],
                "blocked-uri": {"url": "https://evil.example"},
                "source-file": [],
                "disposition": {"unexpected": True},
                "line-number": {"unexpected": True},
            }
        }

        with self.assertLogs("core.csp", level="WARNING") as captured:
            response = self.client.post(
                reverse("csp-report"),
                data=json.dumps(report),
                content_type="application/csp-report",
            )

        self.assertEqual(response.status_code, 204)
        self.assertIn("directive=unknown", captured.output[0])
        self.assertIn("blocked_origin=unknown", captured.output[0])
        self.assertIn("source_origin=unknown", captured.output[0])
        self.assertIn("disposition=unknown", captured.output[0])

    def test_oversized_report_is_rejected(self):
        response = self.client.generic(
            "POST",
            reverse("csp-report"),
            data=b"x" * (MAX_CSP_REPORT_BYTES + 1),
            content_type="application/csp-report",
        )

        self.assertEqual(response.status_code, 413)

    def test_malformed_report_is_ignored_without_error(self):
        response = self.client.generic(
            "POST",
            reverse("csp-report"),
            data=b"not-json",
            content_type="application/csp-report",
        )

        self.assertEqual(response.status_code, 204)

    def test_report_endpoint_accepts_post_only(self):
        response = self.client.get(reverse("csp-report"))

        self.assertEqual(response.status_code, 405)

    @patch("core.csp.cache.add", side_effect=RuntimeError("cache unavailable"))
    def test_rate_limiter_fails_closed_when_cache_is_unavailable(self, cache_add):
        from core.csp import _rate_limited

        self.assertTrue(_rate_limited())
        cache_add.assert_called_once()



@override_settings(
    SECURE_SSL_REDIRECT=False,
    CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}},
    TRUSTED_PROXY_IPS=(),
)
class AdminLoginRateLimitTests(TestCase):
    def setUp(self):
        from django.contrib.auth import get_user_model

        cache.clear()
        self.factory = RequestFactory()
        self.user = get_user_model().objects.create_superuser(
            username="rate-limit-admin",
            email="rate-limit-admin@example.test",
            password="Correct-Admin-Password-2026",
        )

    def make_form(self, password, remote_addr="198.51.100.40", forwarded_for=""):
        from .admin_security import RateLimitedAdminAuthenticationForm

        request = self.factory.post(
            "/admin/login/",
            REMOTE_ADDR=remote_addr,
            HTTP_X_FORWARDED_FOR=forwarded_for,
        )
        return RateLimitedAdminAuthenticationForm(
            request,
            data={"username": self.user.username, "password": password},
        )

    def test_repeated_failures_temporarily_block_further_authentication(self):
        from .admin_security import get_admin_login_cache_keys

        request = self.factory.post("/admin/login/", REMOTE_ADDR="198.51.100.40")
        _, lock_key = get_admin_login_cache_keys(request)

        for _ in range(5):
            form = self.make_form("incorrect-password")
            self.assertFalse(form.is_valid())

        self.assertTrue(cache.get(lock_key))
        blocked_form = self.make_form("Correct-Admin-Password-2026")
        self.assertFalse(blocked_form.is_valid())
        self.assertIn("Неверное имя пользователя или пароль.", str(blocked_form.non_field_errors()))

    def test_successful_authentication_clears_previous_failure_counter(self):
        from .admin_security import get_admin_login_cache_keys

        request = self.factory.post("/admin/login/", REMOTE_ADDR="198.51.100.41")
        attempts_key, lock_key = get_admin_login_cache_keys(request)
        cache.set(attempts_key, 3, timeout=900)

        form = self.make_form("Correct-Admin-Password-2026", remote_addr="198.51.100.41")

        self.assertTrue(form.is_valid())
        self.assertIsNone(cache.get(attempts_key))
        self.assertIsNone(cache.get(lock_key))

    def test_untrusted_forwarded_address_cannot_bypass_ip_throttle(self):
        from .admin_security import get_admin_login_client_ip

        request = self.factory.post(
            "/admin/login/",
            REMOTE_ADDR="198.51.100.42",
            HTTP_X_FORWARDED_FOR="203.0.113.99",
        )

        self.assertEqual(get_admin_login_client_ip(request), "198.51.100.42")

    @override_settings(TRUSTED_PROXY_IPS=("172.30.0.10",))
    def test_real_client_address_is_resolved_from_trusted_proxy(self):
        from .admin_security import get_admin_login_client_ip

        request = self.factory.post(
            "/admin/login/",
            REMOTE_ADDR="172.30.0.10",
            HTTP_X_FORWARDED_FOR="203.0.113.77",
        )

        self.assertEqual(get_admin_login_client_ip(request), "203.0.113.77")

    def test_throttle_fails_closed_when_shared_cache_is_unavailable(self):
        from .admin_security import RateLimitedAdminAuthenticationForm

        request = self.factory.post("/admin/login/", REMOTE_ADDR="198.51.100.43")
        form = RateLimitedAdminAuthenticationForm(
            request,
            data={"username": self.user.username, "password": "Correct-Admin-Password-2026"},
        )
        with patch("core.admin_security.cache.get", side_effect=RuntimeError("cache unavailable")):
            self.assertFalse(form.is_valid())

        self.assertIn("Вход временно недоступен.", str(form.non_field_errors()))


@override_settings(SECURE_SSL_REDIRECT=False)
class AdminPasswordHashingTests(TestCase):
    def setUp(self):
        from django.contrib.auth import get_user_model

        self.user_model = get_user_model()

    def test_argon2id_is_the_preferred_password_hasher(self):
        from django.contrib.auth.hashers import get_hasher

        hasher = get_hasher("default")
        self.assertEqual(hasher.algorithm, "argon2")
        self.assertIn("$argon2id$", hasher.encode("Example-Admin-Password-2026", "test-salt"))

    def test_new_admin_passwords_are_stored_with_argon2id(self):
        from django.contrib.auth.hashers import identify_hasher

        user = self.user_model.objects.create_superuser(
            username="argon-admin",
            email="argon-admin@example.test",
            password="New-Admin-Password-2026",
        )

        self.assertEqual(identify_hasher(user.password).algorithm, "argon2")
        self.assertIn("$argon2id$", user.password)

    def test_successful_login_upgrades_legacy_pbkdf2_password_hash(self):
        from django.contrib.auth import authenticate
        from django.contrib.auth.hashers import identify_hasher, make_password

        password = "Legacy-Admin-Password-2026"
        user = self.user_model.objects.create_superuser(
            username="legacy-admin",
            email="legacy-admin@example.test",
            password="temporary-password",
        )
        self.user_model.objects.filter(pk=user.pk).update(
            password=make_password(password, hasher="pbkdf2_sha256")
        )

        authenticated_user = authenticate(username=user.username, password=password)

        self.assertIsNotNone(authenticated_user)
        user.refresh_from_db()
        self.assertEqual(identify_hasher(user.password).algorithm, "argon2")
        self.assertIn("$argon2id$", user.password)
        self.assertTrue(user.check_password(password))
