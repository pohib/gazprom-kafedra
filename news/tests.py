from datetime import date
from unittest.mock import Mock, patch

from django.contrib import admin
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.template.loader import get_template
from django.test import RequestFactory, SimpleTestCase, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone
from requests.exceptions import Timeout

from .admin import NewsAdmin, NewsSettingsAdmin
from .models import Event, News, NewsImage, NewsSettings, is_safe_image_url
from .services import MAX_NEWS_BODY_LENGTH, MAX_NEWS_TITLE_LENGTH, normalize_vk_post
from .views import _get_fallback_news


class NormalizeVkPostTests(SimpleTestCase):
    def test_unknown_crop_positions_fall_back_to_center(self):
        for crop_position in ("invalid", "top; color", ""):
            with self.subTest(crop_position=crop_position):
                image = NewsImage(crop_position=crop_position)
                self.assertEqual(image.safe_crop_position, "center")

    def test_all_supported_crop_positions_are_preserved(self):
        for crop_position, _label in NewsImage.CROP_CHOICES:
            with self.subTest(crop_position=crop_position):
                image = NewsImage(crop_position=crop_position)
                self.assertEqual(image.safe_crop_position, crop_position)

    def test_remote_news_image_urls_must_be_safe_https(self):
        valid_urls = (
            "https://cdn.example.test/image.jpg",
            "https://cdn.example.test:443/image.jpg",
        )
        invalid_urls = (
            "http://cdn.example.test/image.jpg",
            "//cdn.example.test/image.jpg",
            "javascript:alert(1)",
            "https://user:password@cdn.example.test/image.jpg",
            "https://cdn.example.test\\\\@evil.test/image.jpg",
            "https://cdn.example.test:99999/image.jpg",
            "https://cdn.example.test/image with spaces.jpg",
            "https://cdn.example.test/" + "a" * 500,
        )
        for url in valid_urls:
            with self.subTest(url=url):
                self.assertTrue(is_safe_image_url(url))
        for url in invalid_urls:
            with self.subTest(url=url):
                self.assertFalse(is_safe_image_url(url))

    def test_news_image_model_rejects_unsafe_urls(self):
        image = NewsImage(image_url="http://cdn.example.test/image.jpg")
        with self.assertRaisesMessage(ValidationError, "HTTPS URL"):
            image.clean()

    def test_invalid_stored_image_url_is_not_rendered(self):
        image = NewsImage(image_url="javascript:alert(1)")
        self.assertEqual(image.safe_image_url, "")

    def test_reposts_are_excluded(self):
        self.assertIsNone(
            normalize_vk_post({
                "id": 10,
                "text": "Репост",
                "copy_history": [{"id": 5, "text": "Оригинал"}],
            })
        )

    def test_empty_posts_are_excluded(self):
        self.assertIsNone(normalize_vk_post({"id": 11, "text": "  "}))

    def test_title_is_short_but_body_is_preserved(self):
        body = "Очень длинный заголовок " * 20 + "\nПолный текст новости"
        normalized = normalize_vk_post({"id": 12, "text": body, "date": 1})
        self.assertLessEqual(len(normalized["title"]), MAX_NEWS_TITLE_LENGTH)
        self.assertEqual(normalized["body"], body)

    def test_upstream_body_and_view_count_are_bounded(self):
        normalized = normalize_vk_post({
            "id": 18,
            "text": "x" * (MAX_NEWS_BODY_LENGTH + 100),
            "views": {"count": 10**30},
        })
        self.assertEqual(len(normalized["body"]), MAX_NEWS_BODY_LENGTH)
        self.assertLessEqual(normalized["views"], 2_147_483_647)

    def test_title_uses_first_sentence(self):
        normalized = normalize_vk_post({
            "id": 15,
            "text": "Первая фраза. Вторая фраза с подробностями.",
        })
        self.assertEqual(normalized["title"], "Первая фраза.")

    def test_largest_photo_is_selected_and_duplicates_are_removed(self):
        photo = {
            "type": "photo",
            "photo": {
                "sizes": [
                    {"url": "https://example.test/small.jpg", "width": 100, "height": 100},
                    {"url": "https://example.test/large.jpg", "width": 1200, "height": 800},
                ]
            },
        }
        normalized = normalize_vk_post({
            "id": 13,
            "text": "Новость",
            "attachments": [photo, photo],
        })
        self.assertEqual(normalized["images"], ["https://example.test/large.jpg"])

    def test_invalid_photo_urls_are_ignored_even_when_they_look_like_https(self):
        invalid_urls = (
            "https://user:password@example.test/private.jpg",
            "https://example.test\\@evil.test/photo.jpg",
            "https://exa mple.test/photo.jpg",
            "https://example.test:99999/photo.jpg",
        )
        normalized = normalize_vk_post({
            "id": 17,
            "text": "Новость с поддельными адресами изображений",
            "attachments": [{
                "type": "photo",
                "photo": {
                    "sizes": [
                        {"url": url, "width": 2000, "height": 2000}
                        for url in invalid_urls
                    ] + [
                        {
                            "url": "https://cdn.example.test/valid.jpg",
                            "width": 800,
                            "height": 600,
                        }
                    ]
                },
            }],
        })

        self.assertEqual(normalized["images"], ["https://cdn.example.test/valid.jpg"])

    def test_posts_without_photos_are_valid(self):
        normalized = normalize_vk_post({"id": 14, "text": "Новость без фото"})
        self.assertEqual(normalized["images"], [])

    def test_invalid_metadata_is_ignored_without_rejecting_post(self):
        normalized = normalize_vk_post({
            "id": 16,
            "text": "Новость с некорректными метаданными",
            "date": "not-a-timestamp",
            "views": {"count": "invalid"},
            "attachments": [
                {"type": "photo", "photo": "invalid"},
                {
                    "type": "photo",
                    "photo": {
                        "sizes": [
                            {"url": "javascript:alert(1)", "width": 100, "height": 100},
                            {"url": "https://example.test/ok.jpg", "width": "bad", "height": 800},
                        ]
                    },
                },
            ],
        })
        self.assertIsNone(normalized["date"])
        self.assertEqual(normalized["views"], 0)
        self.assertEqual(normalized["images"], ["https://example.test/ok.jpg"])



@override_settings(
    SECURE_SSL_REDIRECT=False,
    CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}},
)
class EventsViewTests(TestCase):
    def setUp(self):
        cache.clear()
        NewsSettings.objects.create(news_count=6)

    @patch("news.views.random.choice", return_value="blue")
    def test_news_cards_choose_first_safe_image_and_fall_back_for_invalid_images(self, choice):
        with_images = News.objects.create(
            source_id="legacy-images",
            title="Новость с несколькими изображениями",
            body="Тест",
        )
        NewsImage.objects.create(news=with_images, image_url="javascript:alert(1)")
        safe_image = NewsImage.objects.create(
            news=with_images,
            image_url="https://cdn.example.test/safe.jpg",
        )

        invalid_only = News.objects.create(
            source_id="invalid-images",
            title="Новость с некорректными изображениями",
            body="Тест",
        )
        NewsImage.objects.create(news=invalid_only, image_url="javascript:alert(2)")

        cards = {item["post"].source_id: item for item in _get_fallback_news(6)}

        self.assertEqual(cards["legacy-images"]["card_image"], safe_image)
        self.assertIsNone(cards["legacy-images"]["logo_choice"])
        self.assertIsNone(cards["invalid-images"]["card_image"])
        self.assertEqual(cards["invalid-images"]["logo_choice"], "blue")
        choice.assert_called_once()

    @patch("news.services.VK_ACCESS_TOKEN", "")
    @patch("news.services.VK_GROUP_ID", "")
    def test_events_page_serializes_safe_modal_data_with_json_script(self):
        news = News.objects.create(
            source_id="modal-json-test",
            title="</script><script>alert(1)</script>",
            body="Текст публикации",
            views=7,
        )
        NewsImage.objects.create(
            news=news,
            image_url="https://cdn.example.test/safe-modal.jpg",
        )
        NewsImage.objects.create(
            news=news,
            image_url="javascript:alert(1)",
        )

        call_command("sync_vk_news")
        response = self.client.get(reverse("news:events"))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'id="news-posts-data"')
        self.assertEqual(response.context["posts_data"][0]["views"], 7)
        self.assertEqual(
            response.context["posts_data"][0]["images"],
            ["https://cdn.example.test/safe-modal.jpg"],
        )
        html = response.content.decode("utf-8")
        self.assertNotIn("</script><script>alert(1)", html)
        self.assertIn(r"\u003C/script\u003E", html)

    @patch("news.services.VK_ACCESS_TOKEN", "test-token")
    @patch("news.services.VK_GROUP_ID", "1")
    @patch("news.services.requests.get")
    def test_events_page_saves_original_posts_and_skips_reposts(self, get):
        original = {
            "id": 101,
            "text": "Короткий заголовок. " + ("Полный текст новости " * 30),
            "date": 1700000000,
            "views": {"count": 42},
            "attachments": [{
                "type": "photo",
                "photo": {
                    "sizes": [
                        {"url": "https://example.test/cover.jpg", "width": 1280, "height": 720}
                    ]
                },
            }],
        }
        repost = {
            "id": 102,
            "text": "Репост без собственных данных",
            "copy_history": [{"id": 99, "text": "Исходная запись"}],
        }
        api_response = Mock()
        api_response.json.return_value = {"response": {"items": [original, repost]}}
        get.return_value = api_response

        call_command("sync_vk_news")
        response = self.client.get(reverse("news:events"))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(News.objects.count(), 1)
        saved_news = News.objects.get()
        self.assertEqual(saved_news.source_id, "101")
        self.assertEqual(saved_news.title, "Короткий заголовок.")
        self.assertIn("Полный текст новости", saved_news.body)
        self.assertEqual(saved_news.views, 42)
        self.assertEqual(NewsImage.objects.filter(news=saved_news).count(), 1)
        self.assertEqual(saved_news.images.get().image_url, "https://example.test/cover.jpg")


    @patch("news.services.VK_ACCESS_TOKEN", "test-token")
    @patch("news.services.VK_GROUP_ID", "1")
    @patch("news.services.requests.get")
    def test_all_reposts_do_not_delete_existing_news(self, get):
        existing = News.objects.create(
            source_id="existing-101",
            title="Сохранённая новость",
            body="Историческая публикация",
        )
        api_response = Mock()
        api_response.json.return_value = {
            "response": {
                "items": [{
                    "id": 202,
                    "text": "Репост",
                    "copy_history": [{"id": 100, "text": "Оригинал"}],
                }]
            }
        }
        get.return_value = api_response

        call_command("sync_vk_news")
        response = self.client.get(reverse("news:events"))

        self.assertEqual(response.status_code, 200)
        self.assertTrue(News.objects.filter(pk=existing.pk).exists())
        self.assertEqual(News.objects.count(), 1)

    @patch("news.services.VK_ACCESS_TOKEN", "test-token")
    @patch("news.services.VK_GROUP_ID", "1")
    @patch("news.services.requests.get")
    def test_posts_outside_latest_vk_page_are_preserved(self, get):
        existing = News.objects.create(
            source_id="older-303",
            title="Старая новость",
            body="Не должна удаляться при обновлении первой страницы VK",
        )
        api_response = Mock()
        api_response.json.return_value = {
            "response": {
                "items": [{"id": 404, "text": "Новая публикация"}]
            }
        }
        get.return_value = api_response

        call_command("sync_vk_news")
        response = self.client.get(reverse("news:events"))

        self.assertEqual(response.status_code, 200)
        self.assertTrue(News.objects.filter(pk=existing.pk).exists())


    @patch("news.services.VK_ACCESS_TOKEN", "test-token")
    @patch("news.services.VK_GROUP_ID", "1")
    @patch("news.services.requests.get")
    def test_legacy_repost_rows_are_not_shown(self, get):
        News.objects.create(
            source_id="-123456_789",
            title="Старый репост",
            body="Не показывать",
        )
        News.objects.create(
            source_id="505",
            title="Обычная новость",
            body="Показывать",
        )
        api_response = Mock()
        api_response.json.return_value = {
            "response": {"items": [{"id": 606, "text": "Новая новость"}]}
        }
        get.return_value = api_response

        call_command("sync_vk_news")
        response = self.client.get(reverse("news:events"))

        self.assertEqual(response.status_code, 200)
        displayed_ids = {
            item["post"].source_id for item in response.context["posts_extended"]
        }
        self.assertIn("505", displayed_ids)
        self.assertNotIn("-123456_789", displayed_ids)


    @patch("news.services.VK_ACCESS_TOKEN", "test-token")
    @patch("news.services.VK_GROUP_ID", "1")
    @patch("news.services.requests.get", side_effect=Timeout)
    def test_vk_timeout_caches_database_fallback(self, get):
        news = News.objects.create(
            source_id="timeout-fallback",
            title="Сохранённая новость",
            body="Доступна при сбое VK",
        )

        call_command("sync_vk_news")
        response = self.client.get(reverse("news:events"))

        self.assertEqual(response.status_code, 200)
        self.assertIsNotNone(cache.get("events_page_data_v4"))
        self.assertIn(
            news,
            [item["post"] for item in response.context["posts_extended"]],
        )
        get.assert_called_once()

    @patch("news.services.requests.get")
    @patch("news.services.VK_GROUP_ID", "")
    @patch("news.services.VK_ACCESS_TOKEN", "")
    def test_missing_vk_credentials_uses_database_without_network_request(self, get):
        news = News.objects.create(
            source_id="manual-credential-fallback",
            title="Локальная новость",
            body="Текст из базы",
        )

        call_command("sync_vk_news")
        response = self.client.get(reverse("news:events"))

        self.assertEqual(response.status_code, 200)
        self.assertIn(
            news,
            [item["post"] for item in response.context["posts_extended"]],
        )
        get.assert_not_called()

    @patch("news.services.VK_ACCESS_TOKEN", "test-token")
    @patch("news.services.VK_GROUP_ID", "1")
    @patch("news.services.requests.get")
    def test_public_news_request_never_calls_vk_api(self, get):
        response = self.client.get(reverse("news:events"))
        self.assertEqual(response.status_code, 200)
        get.assert_not_called()

    def test_event_templates_compile(self):
        get_template("events.html")
        get_template("event_detail.html")



@override_settings(SECURE_SSL_REDIRECT=False)
class EventsCalendarTests(TestCase):
    def test_calendar_rejects_month_outside_valid_range(self):
        today = timezone.localdate()

        for month in (0, 13):
            with self.subTest(month=month):
                response = self.client.get(
                    reverse(
                        "news:events_calendar_month",
                        kwargs={"year": today.year, "month": month},
                    )
                )
                self.assertEqual(response.status_code, 404)

    def test_calendar_rejects_day_outside_selected_month(self):
        today = timezone.localdate()
        response = self.client.get(
            reverse(
                "news:events_calendar_day",
                kwargs={"year": today.year, "month": 2, "day": 30},
            )
        )
        self.assertEqual(response.status_code, 404)

    def test_calendar_rejects_year_outside_navigation_range(self):
        response = self.client.get(
            reverse("news:events_calendar_year", kwargs={"year": 1900})
        )
        self.assertEqual(response.status_code, 404)

    def test_default_calendar_lists_only_the_month_shown_in_the_grid(self):
        today = timezone.localdate()
        current_month_event = Event.objects.create(
            title="Мероприятие текущего месяца",
            description="Описание",
            event_date_start=date(today.year, today.month, 1),
        )
        other_month = 1 if today.month != 1 else 2
        other_year = today.year if today.month != 1 else today.year - 1
        other_month_event = Event.objects.create(
            title="Мероприятие другого месяца",
            description="Описание",
            event_date_start=date(other_year, other_month, 10),
        )

        response = self.client.get(reverse("news:events_calendar"))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.context["selected_year"], today.year)
        self.assertEqual(response.context["selected_month"], today.month)
        self.assertEqual(
            list(response.context["events"].object_list),
            [current_month_event],
        )
        self.assertNotIn(other_month_event, response.context["events"].object_list)

    def test_year_only_calendar_route_keeps_event_list_aligned_with_selected_month(self):
        today = timezone.localdate()
        selected_event = Event.objects.create(
            title="Выбранный месяц",
            description="Описание",
            event_date_start=date(today.year, today.month, 5),
        )
        another_month = 1 if today.month != 1 else 2
        another_event = Event.objects.create(
            title="Другой месяц",
            description="Описание",
            event_date_start=date(today.year, another_month, 5),
        )

        response = self.client.get(
            reverse("news:events_calendar_year", kwargs={"year": today.year})
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            list(response.context["events"].object_list),
            [selected_event],
        )
        self.assertNotIn(another_event, response.context["events"].object_list)

    def test_calendar_counts_events_per_day_in_one_grouped_result(self):
        today = timezone.localdate()
        event_day = date(today.year, today.month, 10)
        for title in ("Первое мероприятие", "Второе мероприятие"):
            Event.objects.create(
                title=title,
                description="Описание",
                event_date_start=event_day,
            )
        Event.objects.create(
            title="Следующий день",
            description="Описание",
            event_date_start=date(today.year, today.month, 11),
        )

        response = self.client.get(
            reverse("news:events_calendar_year", kwargs={"year": today.year})
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.context["days_with_events_count"], {10: 2, 11: 1})


@override_settings(
    SECURE_SSL_REDIRECT=False,
    CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}},
)
class NewsAdminCacheTests(TestCase):
    def setUp(self):
        cache.clear()
        self.request = RequestFactory().post('/admin/')

        self.form = Mock()

    def assert_events_cache_invalidated(self):
        self.assertIsNone(cache.get('events_page_data_v4'))

    def test_saving_news_invalidates_events_cache(self):
        cache.set('events_page_data_v4', ['stale'])
        news = News.objects.create(source_id='admin-1', title='До', body='Текст')
        news.title = 'После'
        NewsAdmin(News, admin.site).save_model(self.request, news, self.form, True)
        self.assert_events_cache_invalidated()

    def test_saving_news_images_invalidates_events_cache(self):
        cache.set('events_page_data_v4', ['stale'])
        News.objects.create(source_id='admin-2', title='Новость', body='Текст')
        NewsAdmin(News, admin.site).save_related(self.request, self.form, [], True)
        self.assert_events_cache_invalidated()

    def test_saving_news_settings_invalidates_events_cache(self):
        cache.set('events_page_data_v4', ['stale'])
        settings = NewsSettings.objects.create(news_count=6)
        settings.news_count = 8
        NewsSettingsAdmin(NewsSettings, admin.site).save_model(
            self.request, settings, self.form, True
        )
        self.assert_events_cache_invalidated()


    @patch("news.services.VK_ACCESS_TOKEN", "test-token")
    @patch("news.services.VK_GROUP_ID", "1")
    @patch("news.services.requests.get")
    def test_source_ids_with_non_legacy_underscores_are_not_hidden(self, get):
        News.objects.create(
            source_id="manual_campaign_2026",
            title="Ручная публикация",
            body="Должна отображаться",
        )
        api_response = Mock()
        api_response.json.return_value = {
            "response": {"items": [{"id": 607, "text": "Новая новость"}]}
        }
        get.return_value = api_response

        call_command("sync_vk_news")
        response = self.client.get(reverse("news:events"))
        displayed_ids = {
            item["post"].source_id for item in response.context["posts_extended"]
        }
        self.assertIn("manual_campaign_2026", displayed_ids)

    @patch("news.services.VK_ACCESS_TOKEN", "test-token")
    @patch("news.services.VK_GROUP_ID", "1")
    @patch("news.services.requests.get")
    def test_editorial_images_are_not_overwritten_by_vk_sync(self, get):
        news = News.objects.create(
            source_id="808",
            title="Ручной заголовок",
            body="Ручной текст",
            is_images_edited=True,
        )
        NewsImage.objects.create(
            news=news,
            image_url="https://example.test/editorial.jpg",
            crop_position="top",
        )
        api_response = Mock()
        api_response.json.return_value = {
            "response": {"items": [{
                "id": 808,
                "text": "Обновление VK",
                "attachments": [{
                    "type": "photo",
                    "photo": {"sizes": [{
                        "url": "https://example.test/vk.jpg",
                        "width": 1200,
                        "height": 800,
                    }]},
                }],
            }]}
        }
        get.return_value = api_response

        call_command("sync_vk_news")
        self.client.get(reverse("news:events"))

        self.assertEqual(
            list(news.images.values_list("image_url", flat=True)),
            ["https://example.test/editorial.jpg"],
        )

    @patch("news.services.VK_ACCESS_TOKEN", "test-token")
    @patch("news.services.VK_GROUP_ID", "1")
    @patch("news.services.requests.get")
    def test_unchanged_vk_images_keep_crop_position(self, get):
        news = News.objects.create(source_id="809", title="Заголовок", body="Текст")
        NewsImage.objects.create(
            news=news,
            image_url="https://example.test/same.jpg",
            crop_position="bottom",
        )
        api_response = Mock()
        api_response.json.return_value = {
            "response": {"items": [{
                "id": 809,
                "text": "Обновление текста",
                "attachments": [{
                    "type": "photo",
                    "photo": {"sizes": [{
                        "url": "https://example.test/same.jpg",
                        "width": 1200,
                        "height": 800,
                    }]},
                }],
            }]}
        }
        get.return_value = api_response

        call_command("sync_vk_news")
        self.client.get(reverse("news:events"))

        self.assertEqual(news.images.get().crop_position, "bottom")

    def test_editing_news_image_inline_marks_images_as_manual(self):
        news = News.objects.create(
            source_id="admin-images-1",
            title="Новость",
            body="Текст",
        )
        form = Mock(instance=news)
        formset = Mock()
        formset.has_changed.return_value = True

        NewsAdmin(News, admin.site).save_related(
            self.request, form, [formset], True
        )

        news.refresh_from_db()
        self.assertTrue(news.is_images_edited)


@override_settings(SECURE_SSL_REDIRECT=False)
class EventDetailPresentationTests(TestCase):
    def test_event_without_photo_renders_a_designed_cover_fallback(self):
        event = Event.objects.create(
            title="Мероприятие без фотографии",
            description="Описание мероприятия.",
            event_date_start=timezone.localdate(),
        )

        response = self.client.get(reverse("news:event_detail", kwargs={"pk": event.pk}))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'class="event-detail-image event-detail-image-placeholder')
        self.assertContains(response, "СОБЫТИЕ КАФЕДРЫ")
        self.assertNotContains(response, 'src=""')
