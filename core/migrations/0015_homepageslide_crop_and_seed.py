from pathlib import Path
from django.conf import settings
from django.core.files import File
from django.core.files.storage import default_storage
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import migrations, models

SLIDES = (
("image-1.jpg","Выступление на форуме «Россия»","Студентка базовой кафедры ВНИИГАЗа ТИУ на выставке-форуме «Россия»."),
("image-2.jpg","Уникальные проекты магистрантов","Магистранты создают проекты и вносят вклад в научно-исследовательскую деятельность Института."),
("image-3.jpg","Магистранты и ученые","Магистранты встретились с учеными Института на лекции."),
("image-4.jpg","«Энергия опыта»","Магистранты знакомятся с учеными Института."),
("image-6.jpg","Практика в Тюмени","Магистранты проходят практику в Тюменском центре исследований пластовых систем."),
("image-7.jpg","Посещение Сибирского Учебного Центра","Магистранты посетили Сибирский Учебный Центр."),
("image-8.jpg","Международная олимпиада PetroCup","Студенты кафедры выступили в Лиге Северной Евразии PetroCup."),
)

def import_legacy_slides(apps, schema_editor):
    Slide = apps.get_model("core", "HomepageSlide")
    source_dir = Path(settings.BASE_DIR) / "static" / "img" / "carousel"
    titles = set(Slide.objects.values_list("title", flat=True))
    for order, (filename, title, description) in enumerate(SLIDES, 1):
        if title in titles:
            continue
        source = source_dir / filename
        if not source.is_file():
            continue
        target = f"homepage/carousel/{filename}"
        if not default_storage.exists(target):
            with source.open("rb") as stream:
                target = default_storage.save(target, File(stream))
        Slide.objects.create(title=title, description=description, image=target,
                             crop_y=50, sort_order=order * 10, is_active=True)

class Migration(migrations.Migration):
    dependencies = [("core", "0014_homepageslide")]
    operations = [
        migrations.AddField(
            model_name="homepageslide", name="crop_y",
            field=models.PositiveSmallIntegerField(default=50,
                help_text="0 — верх изображения, 50 — центр, 100 — низ. Настройте кадр по предпросмотру.",
                validators=[MinValueValidator(0), MaxValueValidator(100)],
                verbose_name="Вертикальное положение кадра (%)"),
        ),
        migrations.RunPython(import_legacy_slides, migrations.RunPython.noop),
    ]
