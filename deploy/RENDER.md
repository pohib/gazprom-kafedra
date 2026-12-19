# Render deployment

Render runs the existing Dockerfile directly: Django/Gunicorn is the web service, Render PostgreSQL is the database, WhiteNoise serves static assets, and a Render Persistent Disk stores uploaded media. Nginx and Docker Compose are not used on Render.

## Deploy

1. In Render choose **New → Blueprint**, connect `pohib/gazprom-kafedra`, branch `main`, and apply the root `render.yaml`.
2. The Blueprint provisions PostgreSQL 17 and a Docker Web Service in Frankfurt. Both plans are paid; review current Render pricing before applying.
3. The default hostname is `gazprom-kafedra.onrender.com`. If Render assigns another hostname or a custom domain is attached, update `DJANGO_ALLOWED_HOSTS` (hostname only) and `DJANGO_CSRF_TRUSTED_ORIGINS` (full `https://` origin).
4. Set `VK_ACCESS_TOKEN` to the real token if VK synchronization is needed. It is intentionally requested as a dashboard secret and is never committed.
5. The pre-deploy command runs migrations and creates the PostgreSQL cache table. The container entrypoint collects static files. Render terminates HTTPS; Django secure cookies and redirect remain enabled.
6. Create the first admin user from Render Shell: `python manage.py createsuperuser`.

## Storage and operations

- The disk mounted at `/var/data/media` preserves uploaded media across deploys. Static files are collected into the image and served by WhiteNoise.
- `SERVE_MEDIA_FILES=true` enables Django's media endpoint because Render does not run the VPS Nginx container. This is suitable for the current low-volume public site; move media to object storage/CDN before scaling traffic. VPS deployments leave this flag disabled and serve media through Nginx.
- A persistent disk is not a database backup. Configure managed PostgreSQL backups and separately back up media.
- An attached disk prevents horizontal scaling to multiple instances. Keep one instance until media is moved to shared object storage.
- Do not set `POSTGRES_PASSWORD`, `POSTGRES_USER`, or `POSTGRES_DB` on the web service; `DATABASE_URL` is injected from Render PostgreSQL.
- Local development and VPS continue to use Compose + Nginx + PostgreSQL.
