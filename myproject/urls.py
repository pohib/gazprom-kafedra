from django.contrib import admin
from django.urls import path, include
from django.conf import settings
from django.conf.urls.static import static

from core.admin_security import RateLimitedAdminAuthenticationForm

ADMIN_URL = getattr(settings, 'ADMIN_URL', None) or 'admin/'

admin.site.site_header = "Админ-панель"
admin.site.login_form = RateLimitedAdminAuthenticationForm

urlpatterns = [
    path(ADMIN_URL, admin.site.urls),
    path('', include('core.urls')),
]

# Render's persistent disk stores uploaded media but does not provide a
# separate static-file server. Enable Django's media endpoint explicitly
# there; VPS deployments continue to serve /media/ through Nginx.
if settings.DEBUG or settings.SERVE_MEDIA_FILES:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
