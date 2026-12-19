# Production deployment

## First deployment

Install Docker Engine, Compose v2, Git and Python 3 on the VPS. Clone the repository and check out `main`:

```bash
git clone https://github.com/pohib/gazprom-kafedra.git
cd gazprom-kafedra
git switch main
python3 scripts/generate-secrets.py --mode production --env-file .env
```

Set real `DJANGO_ALLOWED_HOSTS`, `DJANGO_CSRF_TRUSTED_ORIGINS`, and `VK_ACCESS_TOKEN` in `.env`. Keep `HTTP_BIND=127.0.0.1` behind the existing HTTPS proxy/tunnel. Restrict .env to the deployment account. Then:

```bash
scripts/deploy-vps.sh
docker compose exec web python manage.py createsuperuser
```

## Routine deployment

```bash
scripts/deploy-vps.sh
```

The script validates production env without printing secrets, requires a clean checkout on main, checks that the branch can fast-forward, starts PostgreSQL and waits for health, creates and verifies a PostgreSQL backup before pulling, builds the app image, waits for health checks, and smoke-tests the homepage and static CSS. If an updated app fails, it attempts to restore the previous image. Database schema changes are not automatically rolled back; write backward-compatible migrations.

Optional overrides: `DEPLOY_BRANCH` (main), `DEPLOY_WAIT_TIMEOUT` (300 seconds), and `DEPLOY_HEALTH_URL` (http://127.0.0.1:8080/).

## Backup and restore

```bash
scripts/backup-vps.sh
scripts/restore-vps.sh backups/postgres-YYYYMMDDTHHMMSSZ.dump
```

Backups are written with restrictive permissions and checked with `pg_restore --list` before being accepted. Restore validates the archive before stopping web/nginx, requires typing RESTORE, and uses PostgreSQL's stop-on-error mode. It does not restore uploaded media. Store copies of database backups off-host and back up the `media_data` volume separately.

Never use `docker compose down -v` on a production host. Do not remove PostgreSQL, media or static volumes during routine deployments.

## Network and TLS

Compose Nginx binds to localhost port 8080 by default. Keep the existing TLS reverse proxy or tunnel in front of it. Do not expose PostgreSQL or Gunicorn publicly. If changing the Compose subnet, update `TRUSTED_PROXY_IPS` and `nginx/default.conf` consistently.

## Render

See [Render deployment](RENDER.md). Render uses managed PostgreSQL, WhiteNoise, a persistent media disk, and Django's opt-in media endpoint; the VPS Compose topology is unchanged.


## Visitor privacy retention

Visitor records remain available for aggregate visit counters, but identifying fields are automatically anonymized after seven days:
- IP address is set to NULL.
- User-Agent and session key are cleared.
- The visit row, timestamp, city and country remain for aggregate statistics.

The Docker Compose `privacy-cleanup` service runs the anonymization command immediately at startup and every 24 hours thereafter. On Render, the `gazprom-kafedra-privacy-cleanup` Cron Job runs daily at 03:00 UTC. Both use the same PostgreSQL database as the web service.

To run the cleanup manually:

```bash
docker compose run --rm --no-deps --entrypoint "python" web manage.py anonymize_old_visits
```

The operation is idempotent and does not delete aggregate visit records.
