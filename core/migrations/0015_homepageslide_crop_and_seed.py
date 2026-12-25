from pathlib import Path

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import migrations, models

SLIDES = (
    ("image-1.jpg", "Выступление на форуме «Россия»", "Студентка базовой кафедры ВНИИГАЗа ТИУ на выставке-форуме «Россия»."),
    ("image-2.jpg", "Уникальные проекты магистрантов", "Магистранты создают проекты и вносят вклад в научно-исследовательскую деятельность Института."),
    ("image-3.jpg", "Магистранты и ученые", "Магистранты встретились с учеными Института на лекции."),
    ("image-4.jpg", "«Энергия опыта»", "Магистранты знакомятся с учеными Института."),
    ("image-6.jpg", "Практика в Тюмени", "Магистранты проходят практику в Тюменском центре исследований пластовых систем."),
    ("image-7.jpg", "Посещение Сибирского Учебного Центра", "Магистранты посетили Сибирский Учебный Центр."),
    ("image-8.jpg", "Международная олимпиада PetroCup", "Студенты кафедры выступили в Лиге Северной Евразии PetroCup."),
)


def import_legacy_slides(apps, schema_editor):
    slide_model = apps.get_model("core", "HomepageSlide")
    source_dir = Path(settings.BASE_DIR) / "static" / "img" / "carousel"
    existing_titles = set(slide_model.objects.values_list("title", flat=True))
    for order, (filename, title, description) in enumerate(SLIDES, start=1):
        if title in existing_titles:
            continue
        relative_path = f"img/carousel/{filename}"
        if not (source_dir / filename).is_file():
            continue
        slide_model.objects.create(
            title=title,
            description=description,
            image="",
            legacy_image_path=relative_path,
            crop_y=50,
            sort_order=order * 10,
            is_active=True,
        )


class Migration(migrations.Migration):
    dependencies = [("core", "0014_homepageslide")]
    operations = [
        migrations.AddField(
            model_name="homepageslide",
            name="crop_y",
            field=models.PositiveSmallIntegerField(
                default=50,
                help_text="0 — верх изображения, 50 — центр, 100 — низ. Настройте кадр по предпросмотру.",
                validators=[MinValueValidator(0), MaxValueValidator(100)],
                verbose_name="Вертикальное положение кадра (%)",
            ),
        ),
        migrations.AddField(
            model_name="homepageslide",
            name="legacy_image_path",
            field=models.CharField(
                blank=True,
                editable=False,
                max_length=255,
                verbose_name="Исходное статическое изображение",
            ),
        ),
        migrations.AlterField(
            model_name="homepageslide",
            name="image",
            field=models.ImageField(
                blank=True,
                upload_to="homepage/carousel/",
                validators=[__import__("core.validators", fromlist=["validate_uploaded_image"]).validate_uploaded_image],
                verbose_name="Фотография",
            ),
        ),
        migrations.RunPython(import_legacy_slides, migrations.RunPython.noop),
    ]
