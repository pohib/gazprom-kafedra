from unittest.mock import patch

from django.contrib.sessions.middleware import SessionMiddleware
from django.test import RequestFactory, TestCase

from .middleware import UniqueVisitMiddleware
from .models import Visit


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
