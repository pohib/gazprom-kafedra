from unittest.mock import patch

from django.contrib.sessions.middleware import SessionMiddleware
from django.template.loader import get_template
from django.test import RequestFactory, TestCase, override_settings
from django.urls import reverse

from .middleware import UniqueVisitMiddleware
from .models import PlanEvent, Visit


class UniqueVisitMiddlewareTests(TestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.session_middleware = SessionMiddleware(lambda request: None)
        self.middleware = UniqueVisitMiddleware(lambda request: None)

    @patch("core.middleware.get_location_from_ip", return_value=("Тюмень", "Россия"))
    def test_first_visit_without_existing_session_is_recorded(self, get_location):
        request = self.factory.get("/", REMOTE_ADDR="203.0.113.10")
        self.session_middleware.process_request(request)

        self.middleware.process_request(request)

        visit = Visit.objects.get()
        self.assertEqual(visit.ip_address, "203.0.113.10")
        self.assertEqual(visit.city, "Тюмень")
        self.assertTrue(request.session.session_key)
        get_location.assert_called_once_with("203.0.113.10")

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
