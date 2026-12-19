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

from .context_processors import site_stats
from .middleware import UniqueVisitMiddleware
from .models import PlanEvent, Visit
from .validators import MAX_IMAGE_PIXELS, MAX_UPLOAD_SIZE, validate_uploaded_image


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

    def test_enrollment_page_does_not_create_configuration_on_get(self):
        response = self.client.get(reverse("enrollment"))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(PlanEvent.objects.count(), 0)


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
        with patch("core.validators.MAX_IMAGE_PIXELS", 5):
            with self.assertRaises(ValidationError):
                validate_uploaded_image(upload)
