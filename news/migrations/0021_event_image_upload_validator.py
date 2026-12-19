from django.db import migrations, models

import core.validators


class Migration(migrations.Migration):

    dependencies = [
        ("news", "0020_news_is_images_edited"),
    ]

    operations = [
        migrations.AlterField(
            model_name="event",
            name="image",
            field=models.ImageField(
                blank=True,
                null=True,
                upload_to="events/",
                validators=[core.validators.validate_uploaded_image],
                verbose_name="Изображение",
            ),
        ),
    ]
