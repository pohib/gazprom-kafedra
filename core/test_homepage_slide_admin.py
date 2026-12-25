from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.urls import reverse

from .models import HomepageSlide


@override_settings(SECURE_SSL_REDIRECT=False)
class HomepageSlideAdminTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.admin_user = get_user_model().objects.create_superuser(
            username="carousel-admin",
            email="carousel-admin@example.test",
            password="test-only-password-123",
        )

    def setUp(self):
        self.client.force_login(self.admin_user)

    def test_legacy_carousel_items_are_imported_and_reference_static_assets(self):
        expected_titles = {
            "Выступление на форуме «Россия»",
            "Уникальные проекты магистрантов",
            "Магистранты и ученые",
            "«Энергия опыта»",
            "Практика в Тюмени",
            "Посещение Сибирского Учебного Центра",
            "Международная олимпиада PetroCup",
        }
        slides = list(HomepageSlide.objects.filter(title__in=expected_titles))
        self.assertEqual({slide.title for slide in slides}, expected_titles)
        self.assertEqual(len(slides), 7)
        for slide in slides:
            self.assertFalse(slide.image)
            self.assertTrue(slide.legacy_image_path.startswith("img/carousel/"))
            self.assertTrue((Path(settings.BASE_DIR) / "static" / slide.legacy_image_path).is_file())
            self.assertEqual(slide.crop_y, 50)

    def test_crop_control_and_live_preview_are_available_in_admin(self):
        slide = HomepageSlide.objects.order_by("sort_order").first()
        response = self.client.get(reverse("admin:core_homepageslide_change", args=[slide.pk]))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'id="id_crop_y"')
        self.assertContains(response, 'type="range"')
        self.assertContains(response, "/static/admin/js/homepage_slide_crop.")
        self.assertContains(response, "homepage-slide-preview")
        self.assertContains(response, "object-position:center 50%")
        self.assertContains(response, "/static/img/carousel/image-1.")

    def test_crop_position_is_saved_per_slide(self):
        slide = HomepageSlide.objects.order_by("sort_order").first()
        response = self.client.post(
            reverse("admin:core_homepageslide_change", args=[slide.pk]),
            {
                "title": slide.title, "description": slide.description, "image": "",
                "crop_y": "73", "sort_order": str(slide.sort_order), "is_active": "on",
            },
        )
        self.assertEqual(response.status_code, 302)
        slide.refresh_from_db()
        self.assertEqual(slide.crop_y, 73)

    def test_homepage_payload_contains_each_slides_crop_position(self):
        response = self.client.get(reverse("index"))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, '"crop_y": 50')
        self.assertContains(response, "/static/img/carousel/image-1.")
