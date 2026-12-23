from datetime import timedelta

from django.contrib.auth import get_user_model
from django.core.cache import cache

from halloffame.models import Graduate
from news.models import News, NewsImage

news, _ = News.objects.update_or_create(
    source_id="browser-modal-smoke-test",
    defaults={
        "title": "Browser modal smoke test",
        "body": ("Long modal content for browser scroll verification. " * 180),
        "is_published": True,
    },
)
NewsImage.objects.filter(news=news).delete()
NewsImage.objects.create(
    news=news,
    image_url="https://example.com/browser-modal-smoke.jpg",
    crop_position="center",
)

Graduate.objects.filter(full_name="Browser Modal Smoke Graduate").delete()
Graduate.objects.create(
    full_name="Browser Modal Smoke Graduate",
    group="QA-01",
    graduation_year=2026,
    specialization="Browser modal regression testing",
    status="Test fixture",
    short_info="Temporary browser-test fixture.",
    description=("Long graduate biography for browser scroll verification. " * 220),
    vkr_theme="Modal positioning and scroll behavior",
    scientific_supervisor="CI fixture",
    key_skills=", ".join(["Python", "Django", "Playwright"] * 30),
    achievements=("A deliberately long achievement entry. " * 40),
    current_work_place="CI only",
)
User = get_user_model()
admin_user, _ = User.objects.get_or_create(
    username="browser-smoke-admin",
    defaults={
        "email": "browser-smoke-admin@example.invalid",
        "is_staff": True,
        "is_superuser": True,
        "is_active": True,
    },
)
admin_user.is_staff = True
admin_user.is_superuser = True
admin_user.is_active = True
admin_user.set_password("ci-browser-smoke-password")
admin_user.save(update_fields=["is_staff", "is_superuser", "is_active", "password"])

Event.objects.update_or_create(
    title="Browser event detail smoke test",
    defaults={
        "description": "Long event description for responsive browser verification. " * 24,
        "event_date_start": timezone.localdate() + timedelta(days=14),
        "event_date_end": timezone.localdate() + timedelta(days=15),
        "registration_deadline": timezone.localdate() + timedelta(days=7),
        "location": "Тюмень",
        "venue": "Тестовая площадка CI",
        "tags": "CI, визуальная регрессия",
        "is_active": True,
    },
)

cache.delete("events_page_data_v4")
print("Browser modal smoke fixtures created.")
