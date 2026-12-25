from django.http import HttpResponse
from django.shortcuts import render
from news.views import events as news_events
from django.views.decorators.csrf import csrf_protect
from django.templatetags.static import static
from .models import HomepageSlide

def healthz(request):
    """Lightweight process health endpoint for deployment probes."""
    return HttpResponse("ok\n", content_type="text/plain; charset=utf-8")


@csrf_protect
def index(request):
    slides = HomepageSlide.objects.filter(is_active=True).order_by("sort_order", "id")
    items = [{"src": slide.image.url if slide.image else static(slide.legacy_image_path), "title": slide.title, "description": slide.description, "crop_y": slide.crop_y} for slide in slides if slide.image or slide.legacy_image_path]
    if not items:
        items = [{"src": static(f"img/carousel/image-{n}.jpg"), "title": title, "description": description, "crop_y": 50} for n, title, description in [
            (1, "Выступление на форуме «Россия»", "Студентка базовой кафедры ВНИИГАЗа ТИУ на выставке-форуме «Россия»."),
            (2, "Уникальные проекты магистрантов", "Магистранты создают проекты и вносят вклад в научно-исследовательскую деятельность Института."),
            (3, "Магистранты и ученые", "Магистранты встретились с учеными Института на лекции."),
            (4, "«Энергия опыта»", "Магистранты знакомятся с учеными Института."),
            (6, "Практика в Тюмени", "Магистранты проходят практику в Тюменском центре исследований пластовых систем."),
            (7, "Посещение Сибирского Учебного Центра", "Магистранты посетили Сибирский Учебный Центр."),
            (8, "Международная олимпиада PetroCup", "Студенты кафедры выступили в Лиге Северной Евразии PetroCup."),
        ]]
    return render(request, "index.html", {"carousel_items": items})

@csrf_protect
def enrollment(request):
    return render(request, 'enrollment.html')

@csrf_protect
def events(request):
    return news_events(request)

@csrf_protect
def achievements(request):
    return render(request, 'achievements.html')

@csrf_protect
def partners(request):
    return render(request, 'partners.html')

@csrf_protect
def plan(request):
    return render(request, 'plan.html')

@csrf_protect
def contact(request):
    return render(request, 'contact.html')
