from django.contrib import admin
from django.db.models import Count
from .models import HomepageSlide, Visit, PlanEvent
from django.db import models
from django import forms
from django.utils import timezone
from django.utils.html import format_html
from django.templatetags.static import static

@admin.register(Visit)
class VisitAdmin(admin.ModelAdmin):
    list_display = ['ip_address', 'city', 'country', 'created_at']
    list_filter = ['city', 'country', 'created_at']
    date_hierarchy = 'created_at'
    readonly_fields = ['ip_address', 'city', 'created_at', 'user_agent']
    exclude = ('session_key',)

    def changelist_view(self, request, extra_context=None):
        city_stats = Visit.objects.values('city').annotate(
            count=Count('city')
        ).order_by('-count')[:10]
        
        extra_context = extra_context or {}
        extra_context['city_stats'] = city_stats
        return super().changelist_view(request, extra_context=extra_context)
    

class PlanEventAdminForm(forms.ModelForm):
    class Meta:
        model = PlanEvent
        fields = '__all__'
        widgets = {
            'month1': forms.TextInput(attrs={'size': 8}),
            'month2': forms.TextInput(attrs={'size': 8}),
            'month3': forms.TextInput(attrs={'size': 8}),
            'month4': forms.TextInput(attrs={'size': 8}),
            'month5': forms.TextInput(attrs={'size': 8}),
            'month6': forms.TextInput(attrs={'size': 8}),
            'day1': forms.NumberInput(attrs={'min': 1, 'max': 31, 'style': 'width:60px'}),
            'day2': forms.NumberInput(attrs={'min': 1, 'max': 31, 'style': 'width:60px'}),
            'day3': forms.NumberInput(attrs={'min': 1, 'max': 31, 'style': 'width:60px'}),
            'day4': forms.NumberInput(attrs={'min': 1, 'max': 31, 'style': 'width:60px'}),
            'day5': forms.NumberInput(attrs={'min': 1, 'max': 31, 'style': 'width:60px'}),
            'day6': forms.NumberInput(attrs={'min': 1, 'max': 31, 'style': 'width:60px'}),
        }

@admin.register(PlanEvent)
class PlanEventAdmin(admin.ModelAdmin):
    form = PlanEventAdminForm
    
    fieldsets = (
        ('Год собеседований', {
            'description': 'Можно автоматически использовать текущий год или указать год вручную.',
            'fields': ('use_current_year', 'myyear')
        }),
        ('Даты собеседований', {
            'description': 'Заполните до шести дат. Для каждой даты выберите день и месяц в одной строке.',
            'fields': (('day1', 'month1'), ('day2', 'month2'), ('day3', 'month3'),
                       ('day4', 'month4'), ('day5', 'month5'), ('day6', 'month6'))
        }),
    )

class HomepageSlideAdminForm(forms.ModelForm):
    class Meta:
        model = HomepageSlide
        fields = "__all__"
        widgets = {"crop_y": forms.NumberInput(attrs={
            "type": "range", "min": "0", "max": "100", "step": "1",
            "class": "homepage-slide-crop-range",
            "aria-label": "Вертикальное положение кадра",
        })}


@admin.register(HomepageSlide)
class HomepageSlideAdmin(admin.ModelAdmin):
    form = HomepageSlideAdminForm
    list_display = ("image_preview", "title", "sort_order", "is_active", "created_at")
    list_editable = ("sort_order", "is_active")
    list_filter = ("is_active",)
    search_fields = ("title", "description")
    ordering = ("sort_order", "id")
    readonly_fields = ("image_preview", "created_at")
    fieldsets = (
        ("Содержимое", {"fields": ("title", "description", "image", "crop_y", "image_preview")}),
        ("Публикация", {"fields": ("is_active", "sort_order", "created_at")}),
    )

    class Media:
        css = {"all": ("admin/css/homepage_slide_crop.css",)}
        js = ("admin/js/homepage_slide_crop.js",)

    @admin.display(description="Предпросмотр")
    def image_preview(self, obj):
        crop_y = obj.crop_y if obj else 50
        if obj and obj.image:
            image_url = obj.image.url
        elif obj and obj.legacy_image_path:
            image_url = static(obj.legacy_image_path)
        else:
            image_url = ""
        if image_url:
            image = format_html(
                '<img data-homepage-slide-preview-image src="{}" alt="" style="object-position:center {}%">',
                image_url, crop_y,
            )
        else:
            image = format_html('<img data-homepage-slide-preview-image src="" alt="" hidden>')
        return format_html(
            '<div class="homepage-slide-preview" data-homepage-slide-preview>{}'
            '<output data-homepage-slide-crop-value>{}%</output></div>',
            image, crop_y,
        )
