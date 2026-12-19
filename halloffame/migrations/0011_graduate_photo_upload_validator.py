from django.db import migrations, models

import core.validators


class Migration(migrations.Migration):

    dependencies = [
        ("halloffame", "0010_alter_graduatecontact_label"),
    ]

    operations = [
        migrations.AlterField(
            model_name="graduate",
            name="photo",
            field=models.ImageField(
                blank=True,
                null=True,
                upload_to="graduates/",
                validators=[core.validators.validate_uploaded_image],
                verbose_name="Фото",
            ),
        ),
    ]
