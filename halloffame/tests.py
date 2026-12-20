from django.core.exceptions import ValidationError
from django.test import TestCase

from .models import Graduate, GraduateContact


class GraduateContactRenderingTests(TestCase):
    def setUp(self):
        self.graduate = Graduate.objects.create(
            full_name="Тестовый выпускник",
            group="ИБ-01",
            graduation_year=2026,
            specialization="Информационная безопасность",
            status="Выпускник",
        )


    def test_contacts_data_is_structured_and_never_contains_markup(self):
        GraduateContact.objects.create(
            graduate=self.graduate,
            contact_type="social",
            label='<img src=x onerror="alert(1)">',
            url="https://example.test/profile",
        )
        GraduateContact.objects.create(
            graduate=self.graduate,
            contact_type="link",
            label="Опасная ссылка",
            url="javascript:alert(1)",
        )

        import json
        contacts = json.loads(self.graduate.get_contacts_data_json())

        self.assertEqual(len(contacts), 2)
        self.assertEqual(contacts[0]["label"], '<img src=x onerror="alert(1)">')
        self.assertEqual(contacts[0]["url"], "https://example.test/profile")
        self.assertEqual(contacts[1]["url"], "")
        self.assertEqual(contacts[1]["label"], "Опасная ссылка")

    def test_contact_labels_are_escaped_before_html_rendering(self):
        GraduateContact.objects.create(
            graduate=self.graduate,
            contact_type="social",
            label='<img src=x onerror="alert(1)">',
            url="https://example.test/profile",
        )

        rendered = self.graduate.get_contacts_html()

        self.assertNotIn("<img", rendered)
        self.assertIn("&lt;img", rendered)
        self.assertIn('rel="noopener noreferrer"', rendered)

    def test_javascript_url_is_rendered_as_plain_text(self):
        GraduateContact.objects.create(
            graduate=self.graduate,
            contact_type="link",
            label="Опасная ссылка",
            url="javascript:alert(1)",
        )

        rendered = self.graduate.get_contacts_html()

        self.assertNotIn("<a ", rendered)
        self.assertNotIn("javascript:", rendered)
        self.assertIn("Опасная ссылка", rendered)

    def test_protocol_relative_url_is_rendered_as_plain_text(self):
        GraduateContact.objects.create(
            graduate=self.graduate,
            contact_type="social",
            label="Соцсеть",
            url="//evil.example/path",
        )

        rendered = self.graduate.get_contacts_html()

        self.assertNotIn("<a ", rendered)
        self.assertIn("Соцсеть", rendered)
        self.assertNotIn("evil.example", rendered)

    def test_http_and_https_urls_remain_clickable(self):
        for url in ("http://example.test/profile", "https://example.test/profile"):
            with self.subTest(url=url):
                GraduateContact.objects.create(
                    graduate=self.graduate,
                    contact_type="link",
                    label="Профиль",
                    url=url,
                )

        rendered = self.graduate.get_contacts_html()

        self.assertIn('href="http://example.test/profile"', rendered)
        self.assertIn('href="https://example.test/profile"', rendered)
        self.assertEqual(rendered.count('rel="noopener noreferrer"'), 2)

    def test_malformed_http_urls_are_rendered_as_plain_text(self):
        invalid_urls = (
            "https://exa mple.test/path",
            "https://example.test\\@evil.test/path",
            "https://example.test:99999/path",
        )
        for index, url in enumerate(invalid_urls):
            GraduateContact.objects.create(
                graduate=self.graduate,
                contact_type="link",
                label=f"Некорректная ссылка {index}",
                url=url,
            )

        rendered = self.graduate.get_contacts_html()

        self.assertNotIn("<a ", rendered)
        for index in range(len(invalid_urls)):
            self.assertIn(f"Некорректная ссылка {index}", rendered)

    def test_model_validation_rejects_unsafe_urls(self):
        for url in (
            "javascript:alert(1)",
            "//evil.example/path",
            "https://user:password@example.test/profile",
            "https://exa mple.test/path",
            "https://example.test\\@evil.test/path",
            "https://example.test:99999/path",
        ):
            with self.subTest(url=url):
                contact = GraduateContact(
                    graduate=self.graduate,
                    contact_type="link",
                    label="Профиль",
                    url=url,
                )
                with self.assertRaises(ValidationError):
                    contact.full_clean()
