from django.test import SimpleTestCase

from .vk import MAX_NEWS_TITLE_LENGTH, normalize_vk_post


class NormalizeVkPostTests(SimpleTestCase):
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
        body = "Очень длинный заголовок " * 20 + "\\nПолный текст новости"
        normalized = normalize_vk_post({"id": 12, "text": body, "date": 1})
        self.assertLessEqual(len(normalized["title"]), MAX_NEWS_TITLE_LENGTH)
        self.assertEqual(normalized["body"], body)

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

    def test_posts_without_photos_are_valid(self):
        normalized = normalize_vk_post({"id": 14, "text": "Новость без фото"})
        self.assertEqual(normalized["images"], [])
