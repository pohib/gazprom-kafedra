from django.contrib import admin
from .models import Graduate, GraduateContact

class ContactInline(admin.StackedInline):
    model = GraduateContact
    extra = 1
    class Media:
        js = ('admin/js/contact_admin.js',)

@admin.register(Graduate)
class GraduateAdmin(admin.ModelAdmin):
    list_display = ('full_name', 'group', 'graduation_year', 'status')
    inlines = [ContactInline]
    list_filter = ('graduation_year', 'group')
    search_fields = ('full_name', 'group', 'current_work_place', 'vkr_theme')
    
    fieldsets = (
        ('Профиль выпускника', {
            'description': 'Имя, фотография и текст, который увидят посетители сайта.',
            'fields': ('full_name', 'photo', 'short_info', 'description')
        }),
        ('Образование', {
            'description': 'Год и месяц выпуска, учебная группа и тема выпускной работы.',
            'fields': (('graduation_year', 'graduation_month'), 'group', 'vkr_theme', 'scientific_supervisor')
        }),
        ('Карьера и достижения', {
            'description': 'Заполняйте только подтверждённые сведения о профессиональном пути выпускника.',
            'fields': ('specialization', 'status', 'current_work_place', 'key_skills', 'achievements')
        }),
    )