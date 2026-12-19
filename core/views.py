from django.http import HttpResponse
from django.shortcuts import render
from news.views import events as news_events
from django.views.decorators.csrf import csrf_protect

def healthz(request):
    """Lightweight process health endpoint for deployment probes."""
    return HttpResponse("ok\n", content_type="text/plain; charset=utf-8")


@csrf_protect
def index(request):
    return render(request, 'index.html')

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
