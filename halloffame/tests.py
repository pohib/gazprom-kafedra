from django.test import TestCase

from .models import Graduate, GraduateContact


class GraduateContactRenderingTests(TestCase):
    def test_contact_labels_are_escaped_before_html_rendering(self):
        graduate = Graduate.objects.create(
            full_name="Тестовый выпускник",
            group="ИБ-01",
            graduation_year=2026,
            specialization="Информационная безопасность",
            status="Выпускник",
        )
        GraduateContact.objects.create(
            graduate=graduate,
            contact_type="social",
            label='<img src=x onerror="alert(1)">',
            url="https://example.test/profile",
        )

        rendered = graduate.get_contacts_html()

        self.assertNotIn("<img", rendered)
        self.assertIn("&lt;img", rendered)
        self.assertIn('rel="noopener noreferrer"', rendered)
