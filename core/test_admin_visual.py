from django.contrib import admin
from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.urls import reverse

from news.models import News

from .admin_security import RateLimitedAdminAuthenticationForm


@override_settings(SECURE_SSL_REDIRECT=False)
class AdminVisualSmokeTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.admin_user = get_user_model().objects.create_superuser(
            username="visual-admin",
            email="visual-admin@example.test",
            password="test-only-password-123",
        )

    def setUp(self):
        self.client.force_login(self.admin_user)

    def test_login_page_uses_the_custom_brand_shell_and_stylesheet(self):
        self.client.logout()
        response = self.client.get(reverse("admin:login"))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'class="admin-login-card"')
        self.assertContains(response, 'class="admin-login-card"')
        self.assertContains(response, "Панель входа")
        self.assertNotContains(response, "admin-login-aside")
        self.assertNotContains(response, "admin-login-security")
        self.assertNotContains(response, "Вернуться на публичный сайт")
        self.assertContains(response, '/static/css/admin.')
        rendered = response.content.decode("utf-8")
        self.assertLess(
            rendered.index("/static/admin/css/responsive."),
            rendered.index("/static/css/admin."),
            "The branded stylesheet must load after Django's responsive stylesheet.",
        )
        self.assertNotContains(response, "Django administration")
        self.assertNotContains(response, 'class="admin-login-security"')
        self.assertEqual(response["X-Robots-Tag"], "noindex, nofollow, noarchive")
        self.assertEqual(response["Referrer-Policy"], "strict-origin-when-cross-origin")
        self.assertIn("no-store", response["Cache-Control"])
        self.assertIs(admin.site.login_form, RateLimitedAdminAuthenticationForm)
        self.assertContains(response, 'autocomplete="username"')
        self.assertContains(response, 'autocomplete="current-password"')

    def test_dashboard_uses_custom_working_panel_and_sidebar(self):
        response = self.client.get(reverse("admin:index"))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'class="admin-dashboard"')
        self.assertContains(response, 'id="nav-sidebar"')
        self.assertContains(response, "Панель управления")
        self.assertContains(response, "Посетители · всего")
        self.assertContains(response, "Посетители · сегодня")
        self.assertContains(response, "Посетители · 7 дней")
        self.assertNotContains(response, "Газпром ВНИИГАЗ")
        self.assertContains(response, "Разделы управления")
        self.assertContains(response, "Быстрое добавление")
        self.assertContains(response, reverse("admin:news_news_add"))
        self.assertContains(response, reverse("admin:news_event_add"))
        self.assertContains(response, reverse("admin:halloffame_graduate_add"))
        self.assertContains(response, reverse("admin:core_homepageslide_add"))
        self.assertContains(response, reverse("admin:core_planevent_add"))
        self.assertNotContains(response, "Django administration")

    def test_news_changelist_keeps_native_search_filters_and_actions(self):
        response = self.client.get(reverse("admin:news_news_changelist"))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'id="changelist"')
        self.assertContains(response, 'name="q"')
        self.assertContains(response, 'id="changelist-filter"')
        self.assertContains(response, "Добавить Новость")
        self.assertContains(response, 'class="admin-sidebar"')

    def test_news_add_form_keeps_native_fields_and_save_actions(self):
        response = self.client.get(reverse("admin:news_news_add"))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'name="title"')
        self.assertContains(response, 'name="body"')
        self.assertContains(response, 'class="submit-row"')
        self.assertContains(response, "Сохранить")
        self.assertContains(response, 'class="admin-editor"')
        self.assertContains(response, 'data-admin-editor-intro')
        self.assertContains(response, "Материал новости")
        self.assertContains(response, "Редактура и синхронизация")
        self.assertContains(response, "admin-editor.")
        self.assertContains(response, "admin-editor.")

    def test_event_and_graduate_forms_use_the_custom_editor_and_stacked_records(self):
        event_response = self.client.get(reverse("admin:news_event_add"))
        self.assertEqual(event_response.status_code, 200)
        self.assertContains(event_response, 'data-admin-editor')
        self.assertContains(event_response, "Даты и время")
        self.assertContains(event_response, 'type="file"')

        graduate_response = self.client.get(reverse("admin:halloffame_graduate_add"))
        self.assertEqual(graduate_response.status_code, 200)
        self.assertContains(graduate_response, 'data-admin-editor')
        self.assertContains(graduate_response, "Образование")
        self.assertContains(graduate_response, "Карьера и достижения")
        self.assertContains(graduate_response, "inline-related")

    def test_admin_visual_fuzz_titles_are_escaped_and_layout_hooks_survive(self):
        payloads = [
            "<script>alert(1)</script>",
            "</td><img src=x onerror=alert(1)>",
            "'; \" onmouseover=\"alert(1)",
            "Кафедра Газпром — ТИУ",
            "漢字かなカナ 한글 العربية עברית",
            "A\u0301e\u0308 👩🏽‍💻 🛢️",
            "x" * 1900,
            "><svg><foreignObject><p>fuzz</p></foreignObject></svg>",
        ]
        for index in range(32):
            seed = payloads[index % len(payloads)]
            title = (seed + f" [{index}] ")[:2000]
            News.objects.create(
                source_id=f"admin-visual-fuzz-{index}",
                title=title,
                body="Generated visual regression fixture",
            )

        response = self.client.get(reverse("admin:news_news_changelist"))
        self.assertEqual(response.status_code, 200)
        html = response.content.decode("utf-8")
        self.assertNotIn("<script>alert(1)</script>", html)
        self.assertNotIn("<img src=x onerror=alert(1)>", html)
        self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", html)
        self.assertIn('id="result_list"', html)
        self.assertIn('id="changelist"', html)
        self.assertIn('class="admin-sidebar"', html)
