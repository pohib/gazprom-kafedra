from django.contrib import admin
from django.core.cache import cache
from django.utils.html import format_html

from .models import Event, News, NewsImage, NewsSettings

EVENTS_PAGE_CACHE_KEY = 'events_page_data_v4'


def invalidate_events_page_cache():
    cache.delete(EVENTS_PAGE_CACHE_KEY)

class NewsImageInline(admin.TabularInline):
    model = NewsImage
    extra = 1
    max_num = 24
    fields = ('image_url', 'crop_position', 'image_preview')
    verbose_name = 'Фотография новости'
    verbose_name_plural = 'Фотографии новости — добавляйте несколько строк подряд'
    readonly_fields = ('image_preview',)
    
    def image_preview(self, obj):
        if obj.safe_image_url:
            return format_html(
                '<img src="{}" width="100" height="150" style="object-fit: cover; object-position: {}; border-radius: 4px;" />',
                obj.safe_image_url,
                obj.safe_crop_position
            )
        return '' 
    image_preview.allow_tags = True
    image_preview.short_description = 'Превью изображения'

@admin.register(News)
class NewsAdmin(admin.ModelAdmin):
    list_display = ('title', 'date', 'is_published', 'is_title_edited', 'is_body_edited', 'is_images_edited')
    list_filter = ('is_published', 'date')
    search_fields = ('title', 'body')
    ordering = ('-date',)
    inlines = (NewsImageInline,)
    fieldsets = (
        ('Материал новости', {
            'description': 'Подготовьте заголовок и основной текст публикации. Изменения сохраняются как единый материал.',
            'fields': ('title', 'body'),
        }),
        ('Публикация', {
            'description': 'Управляйте датой выхода и видимостью материала на публичном сайте.',
            'fields': ('date', 'is_published'),
        }),
        ('Редактура и синхронизация', {
            'description': 'Служебные параметры VK и ручной фиксации изменений. Обычно их не требуется менять.',
            'classes': ('collapse',),
            'fields': ('views', 'source_id', 'is_title_edited', 'is_body_edited', 'is_images_edited', 'auto_title_sentences'),
        }),
    )
    readonly_fields = ('source_id',)

    def get_queryset(self, request):
        return super().get_queryset(request).order_by('-date')
    
    def save_model(self, request, obj, form, change):
        super().save_model(request, obj, form, change)
        invalidate_events_page_cache()

    def save_related(self, request, form, formsets, change):
        image_formsets_changed = any(formset.has_changed() for formset in formsets)
        super().save_related(request, form, formsets, change)
        if image_formsets_changed and not form.instance.is_images_edited:
            form.instance.is_images_edited = True
            form.instance.save(update_fields=["is_images_edited"])
        invalidate_events_page_cache()

    def delete_model(self, request, obj):
        super().delete_model(request, obj)
        invalidate_events_page_cache()

    def delete_queryset(self, request, queryset):
        super().delete_queryset(request, queryset)
        invalidate_events_page_cache()

@admin.register(NewsSettings)
class NewsSettingsAdmin(admin.ModelAdmin):
    list_display = ('news_count',)

    def save_model(self, request, obj, form, change):
        super().save_model(request, obj, form, change)
        invalidate_events_page_cache()

    def delete_model(self, request, obj):
        super().delete_model(request, obj)
        invalidate_events_page_cache()

    def delete_queryset(self, request, queryset):
        super().delete_queryset(request, queryset)
        invalidate_events_page_cache()

@admin.register(Event)
class EventAdmin(admin.ModelAdmin):
    list_display = ('title', 'event_date_start', 'event_date_end', 'registration_deadline', 'is_active')
    list_filter = ('event_date_start', 'is_active')
    search_fields = ('title', 'description')
    date_hierarchy = 'event_date_start'
    list_editable = ('is_active',)
    readonly_fields = ('created_at',)
    fieldsets = (
        ('Основное', {
            'description': 'Название, обложка и состояние публикации мероприятия.',
            'fields': ('title', 'image', 'is_active')
        }),
        ('Даты и время', {
            'description': 'Укажите начало, окончание и крайний срок регистрации. Необязательные даты можно оставить пустыми.',
            'fields': ('event_date_start', 'event_date_end', 'registration_deadline')
        }),
        ('Место', {
            'description': 'Место проведения и конкретная площадка, если они известны.',
            'fields': ('location', 'venue')
        }),
        ('Описание', {
            'description': 'Подробный текст и ключевые теги через запятую.',
            'fields': ('description', 'tags')
        }),
        ('Системное', {
            'fields': ('created_at',),
            'classes': ('collapse',)
        }),
    )