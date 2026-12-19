from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("news", "0019_alter_news_source_id_alter_news_title"),
    ]

    operations = [
        migrations.AddField(
            model_name="news",
            name="is_images_edited",
            field=models.BooleanField(
                default=False,
                help_text="Если включено, синхронизация VK не будет заменять фотографии этой новости.",
                verbose_name="Фотографии отредактированы вручную",
            ),
        ),
    ]
