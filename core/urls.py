from django.urls import path, include
from . import views
from .csp import csp_report

urlpatterns = [
    path('csp-report/', csp_report, name='csp-report'),
    path('healthz/', views.healthz, name='healthz'),
    path('', views.index, name='index'),
    path('plan/', views.plan, name='plan'),
    path('partners/', views.partners, name='partners'),
    path('enrollment/', views.enrollment, name='enrollment'),
    path('events/', include('news.urls')),
    path('achievements/', views.achievements, name='achievements'),
    path('contact/', views.contact, name='contact'),
    path('', include('halloffame.urls')),
]
