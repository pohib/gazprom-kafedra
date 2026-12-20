from datetime import date
import json
from urllib.parse import urlsplit

from django.core.exceptions import ValidationError
from django.core.validators import URLValidator
from django.db import models
from django.utils.html import format_html, format_html_join

from core.validators import validate_uploaded_image

MONTHS_RU = {
    1: 'Январь', 2: 'Февраль', 3: 'Март', 4: 'Апрель', 5: 'Май', 6: 'Июнь',
    7: 'Июль', 8: 'Август', 9: 'Сентябрь', 10: 'Октябрь', 11: 'Ноябрь', 12: 'Декабрь',
}


def current_month_name_ru():
    today = date.today()
    return MONTHS_RU[today.month]


def is_safe_contact_url(value):
    """Allow only absolute HTTP(S) URLs without credentials or control characters."""
    if (
        not isinstance(value, str)
        or not value
        or value != value.strip()
        or any(char.isspace() or char == "\\" or ord(char) < 32 or ord(char) == 127 for char in value)
    ):
        return False

    try:
        parsed = urlsplit(value)
        port = parsed.port
        if not (
            parsed.scheme.lower() in {'http', 'https'}
            and bool(parsed.hostname)
            and bool(parsed.netloc)
            and parsed.username is None
            and parsed.password is None
            and (port is None or 1 <= port <= 65535)
        ):
            return False
        URLValidator(schemes=['http', 'https'])(value)
        return True
    except (ValueError, ValidationError):
        return False


class Graduate(models.Model):
    full_name = models.CharField('ФИО', max_length=200)
    photo = models.ImageField(
        "Фото",
        upload_to="graduates/",
        blank=True,
        null=True,
        validators=[validate_uploaded_image],
    )

    group = models.CharField('Группа', max_length=50)
    graduation_year = models.IntegerField('Год выпуска')
    graduation_month = models.CharField(
        'Месяц выпуска',
        max_length=20,
        default=current_month_name_ru
    )
    vkr_theme = models.CharField('Тема ВКР/диплома', max_length=400, blank=True, null=True)
    scientific_supervisor = models.CharField('Научный руководитель', max_length=200, blank=True, null=True)

    specialization = models.CharField('Направление деятельности', max_length=300)
    status = models.CharField('Статус', max_length=100, help_text="Например: Выпускник / Аспирант / Магистрант")
    current_work_place = models.CharField('Текущее место работы', max_length=300, blank=True, null=True)
    key_skills = models.TextField('Ключевые навыки', blank=True, null=True, help_text="Введите через запятую: Python, SQL, CRM")
    achievements = models.TextField('Достижения', blank=True, null=True)

    short_info = models.TextField(
        'Коротко о выпускнике',
        max_length=500,
        blank=True,
        null=True,
        help_text="Отображается в карточке в стеклянном блоке"
    )
    description = models.TextField('Полная биография', blank=True, null=True, help_text="Отображается в модальном окне")

    created_at = models.DateTimeField('Дата добавления', auto_now_add=True)

    class Meta:
        ordering = ['-graduation_year', 'full_name']
        verbose_name = 'Выпускник'
        verbose_name_plural = 'Выпускники'

    def __str__(self):
        return f"{self.full_name} ({self.graduation_year})"

    def get_contacts_data_json(self):
        """Return contact data for safe client-side DOM construction."""
        contacts = []
        for contact in self.contacts_set.all():
            if contact.contact_type not in {'text', 'link', 'social'}:
                continue
            label = (contact.label or '').strip()
            url = contact.url if is_safe_contact_url(contact.url) else ''
            if contact.contact_type == 'text':
                if label:
                    contacts.append({'type': 'text', 'label': label})
            elif contact.contact_type == 'link':
                display_text = label or (contact.url if not url else url) or 'Контакт'
                contacts.append({
                    'type': 'link',
                    'label': display_text,
                    'url': url,
                })
            else:
                contacts.append({
                    'type': 'social',
                    'label': label or 'Контакт',
                    'url': url,
                })
        return json.dumps(contacts, ensure_ascii=False)

    def get_contacts_html(self):
        html_parts = []
        for contact in self.contacts_set.all():
            if contact.contact_type == 'text':
                if contact.label:
                    html_parts.append(format_html('<span>{}</span>', contact.label))

            elif contact.contact_type == 'link':
                display_text = contact.label or contact.url or 'Контакт'
                if is_safe_contact_url(contact.url):
                    html_parts.append(format_html(
                        '<a href="{}" class="contact-link" target="_blank" rel="noopener noreferrer">{}</a>',
                        contact.url,
                        display_text,
                    ))
                else:
                    html_parts.append(format_html('<span>{}</span>', display_text))

            elif contact.contact_type == 'social':
                label = contact.label or "Контакт"
                if is_safe_contact_url(contact.url):
                    html_parts.append(format_html(
                        '{}: <a href="{}" class="contact-link" target="_blank" rel="noopener noreferrer">перейти</a>',
                        label,
                        contact.url,
                    ))
                else:
                    html_parts.append(format_html('<span>{}</span>', label))

        return format_html_join("; ", "{}", ((part,) for part in html_parts))


class GraduateContact(models.Model):
    CONTACT_TYPES = (
        ('text', 'Просто текст (Телефон, адрес)'),
        ('link', 'Ссылка (Сайт, Портфолио)'),
        ('social', 'Текст + Ссылка (Телеграм, ВК)'),
    )

    graduate = models.ForeignKey(
        Graduate,
        related_name='contacts_set',
        on_delete=models.CASCADE,
        verbose_name='Выпускник'
    )

    contact_type = models.CharField('Тип контакта', max_length=10, choices=CONTACT_TYPES, default='text')
    label = models.CharField('Заголовок/Текст', blank=True, null=True, max_length=100, help_text="Например: 'Телеграм' или номер телефона")

    url = models.URLField(
        'Ссылка',
        blank=True,
        null=True,
        help_text="Обязательно с http:// или https://"
    )

    def clean(self):
        super().clean()
        if self.contact_type == 'text' and not self.label:
            raise ValidationError({'label': 'Заполните текст контакта (например, номер телефона).'})

        if self.contact_type in ['link', 'social'] and not self.url:
            raise ValidationError({'url': 'Укажите ссылку (URL).'})

        if self.url and not is_safe_contact_url(self.url):
            raise ValidationError({'url': 'Разрешены только абсолютные ссылки http:// и https:// без учётных данных.'})

    class Meta:
        verbose_name = 'Контакт'
        verbose_name_plural = 'Контакты'

    def __str__(self):
        return f"{self.label or self.url} ({self.get_contact_type_display()})"
