from django.db import migrations, models
import core.validators

class Migration(migrations.Migration):
    dependencies = [("core", "0013_anonymize_old_visit_ips")]
    operations = [migrations.CreateModel(name="HomepageSlide", fields=[("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")), ("title", models.CharField(max_length=200, verbose_name="Заголовок")), ("description", models.TextField(blank=True, verbose_name="Описание")), ("image", models.ImageField(upload_to="homepage/carousel/", validators=[core.validators.validate_uploaded_image], verbose_name="Фотография")), ("sort_order", models.PositiveIntegerField(default=0, verbose_name="Порядок")), ("is_active", models.BooleanField(default=True, verbose_name="Показывать на главной")), ("created_at", models.DateTimeField(auto_now_add=True, verbose_name="Добавлено"))], options={"ordering": ["sort_order", "id"], "verbose_name": "Слайд главной страницы", "verbose_name_plural": "Карусель главной страницы"})]
