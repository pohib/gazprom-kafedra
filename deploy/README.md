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

The Docker Compose `privacy-cleanup` service anonymizes visitor records hourly. On Render, the `gazprom-kafedra-privacy-cleanup` Cron Job runs hourly and anonymizes visitor records in the shared PostgreSQL database. Render-managed PostgreSQL recovery and export retention is controlled by Render; see its current [backup policy](https://render.com/docs/postgresql-backups). Render Cron Jobs have a minimum monthly charge of $1 per service.

To run the cleanup manually:

```bash
docker compose exec web python manage.py anonymize_old_visits
```

The anonymization operation is idempotent and does not delete aggregate visit records.

Database dump archives are separate copies of personal data. On VPS, schedule the supplied backup-pruning script on the host; copies stored off-host must have the same retention configured at their destination. Uploaded media files are not affected by this database retention policy.

Add this host cron entry (replace the path with the actual checkout path):

```cron
0 * * * * /path/to/gazprom-kafedra/scripts/prune-db-backups.sh
```

The script only removes PostgreSQL `.dump` files older than seven days from the repository's `backups/` directory.

## Uploaded image limits

Graduate photos and event images are validated in Django admin before storage. Each image is limited to 10 MiB and 40 megapixels; invalid or malformed image data is rejected. The VPS Nginx request-body limit remains 20 MiB.
