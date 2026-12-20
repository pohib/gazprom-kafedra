# Deployment

## Local development with the production-shaped stack

The default Compose stack starts the complete topology: PostgreSQL, Django/Gunicorn, the privacy cleanup worker and Nginx. Nginx is the only reverse proxy; no external proxy is required.

    cp .env.example .env
    python3 scripts/generate-secrets.py --mode dev --env-file .env
    docker compose up -d --build --wait

Open http://127.0.0.1:8080/. The same app and Nginx configuration are used on VPS; only host port bindings and the optional TLS listener differ.

### Optional local HTTPS

Create a self-signed certificate. Browsers will warn until the local certificate/CA is trusted:

    mkdir -p certs
    openssl req -x509 -nodes -newkey rsa:3072 -days 365 \
      -keyout certs/privkey.pem -out certs/fullchain.pem \
      -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1"

Uncomment COMPOSE_FILE=compose.yaml:compose.tls.yaml in .env, keep HTTPS_BIND=127.0.0.1 and HTTPS_PORT=8443, then run:

    docker compose up -d --build --wait

Open https://localhost:8443/. The TLS overlay adds a TLS listener to the existing Nginx virtual host; it does not add another proxy. The same overlay is used on VPS with a publicly trusted certificate.

## First VPS deployment

Install Docker Engine, Compose v2, Git, Python 3 and OpenSSL. Clone the repository and check out main:

    git clone https://github.com/pohib/gazprom-kafedra.git
    cd gazprom-kafedra
    git switch main
    python3 scripts/generate-secrets.py --mode production --env-file .env

Set real DJANGO_ALLOWED_HOSTS, DJANGO_CSRF_TRUSTED_ORIGINS, and VK_ACCESS_TOKEN in .env. Put the certificate chain and matching private key on the VPS, then configure:

    HTTP_BIND=0.0.0.0
    HTTP_PORT=80
    HTTPS_BIND=0.0.0.0
    HTTPS_PORT=443
    TLS_CERTIFICATE_FILE=./certs/fullchain.pem
    TLS_PRIVATE_KEY_FILE=./certs/privkey.pem
    COMPOSE_FILE=compose.yaml:compose.tls.yaml

TLS_CERTIFICATE_FILE points to the PEM full chain (server certificate followed by intermediate certificates); TLS_PRIVATE_KEY_FILE points to its matching unencrypted PEM private key. Keep the key outside Git, restrict the .env and key permissions, and ensure the Nginx container's unprivileged UID (101) can read the key (for example, grant group-read access through a dedicated host group). Do not paste PEM contents into .env: Compose env files are not a safe secret-file transport and multiline key material is fragile. The paths belong in .env; the key bytes stay in a protected file.

Open inbound TCP ports 80 and 443 in the VPS firewall/security group. Nginx serves HTTPS directly on 443 and redirects HTTP on port 80 to HTTPS. No Caddy, Certbot, host-level reverse proxy, or ACME account is needed when you supply an existing certificate.

Run:

    scripts/deploy-vps.sh
    docker compose exec web python manage.py createsuperuser

The deploy script validates production env without printing secrets, requires a clean checkout on main, checks that the branch can fast-forward, starts PostgreSQL and waits for health, creates and verifies a PostgreSQL backup before pulling, builds the app image, waits for health checks, and smoke-tests Nginx internally. If an updated app fails, it attempts to restore the previous image. Database schema changes are not automatically rolled back; write backward-compatible migrations.

## Routine deployment

    scripts/deploy-vps.sh

## Backup and restore

    scripts/backup-vps.sh
    scripts/restore-vps.sh backups/postgres-YYYYMMDDTHHMMSSZ.dump

Backups are written with restrictive permissions and checked with pg_restore --list before being accepted. Restore validates the archive before stopping web/nginx, requires typing RESTORE, and uses PostgreSQL's stop-on-error mode. It does not restore uploaded media. Store copies of database backups off-host and back up the media_data volume separately.

Never use docker compose down -v on a production host. Do not remove PostgreSQL, media or static volumes during routine deployments.

## Render

See RENDER.md. Render uses managed PostgreSQL, WhiteNoise, a persistent media disk, and Django's opt-in media endpoint; the VPS Compose topology is unchanged. Render terminates TLS itself and does not use the Compose TLS overlay.

## Visitor privacy retention

Visitor records remain available for aggregate visit counters, but identifying fields are automatically anonymized after seven days:
- IP address is set to NULL.
- User-Agent and session key are cleared.
- The visit row, timestamp, city and country remain for aggregate statistics.

The Docker Compose privacy-cleanup service anonymizes visitor records hourly. On Render, the gazprom-kafedra-privacy-cleanup Cron Job runs hourly and anonymizes visitor records in the shared PostgreSQL database. Render-managed PostgreSQL recovery and export retention is controlled by Render; see its current backup policy: https://render.com/docs/postgresql-backups. Render Cron Jobs have a minimum monthly charge of $1 per service.

To run the cleanup manually:

    docker compose exec web python manage.py anonymize_old_visits

The anonymization operation is idempotent and does not delete aggregate visit records.

Database dump archives are separate copies of personal data. On VPS, schedule the supplied backup-pruning script on the host; copies stored off-host must have the same retention configured at their destination. Uploaded media files are not affected by this database retention policy.

Add this host cron entry (replace the path with the actual checkout path):

    0 * * * * /path/to/gazprom-kafedra/scripts/prune-db-backups.sh

The script only removes PostgreSQL .dump files older than seven days from the repository's backups/ directory.

## Uploaded image limits

Graduate photos and event images are validated in Django admin before storage. Each image is limited to 10 MiB and 40 megapixels; invalid or malformed image data is rejected. The VPS Nginx request-body limit remains 20 MiB.
