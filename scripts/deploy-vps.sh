#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
BRANCH="${DEPLOY_BRANCH:-main}"
WAIT_TIMEOUT="${DEPLOY_WAIT_TIMEOUT:-300}"
PROJECT="${COMPOSE_PROJECT_NAME:-$(basename "$ROOT")}"
IMAGE_TAG="${PROJECT}-web:latest"
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
log() { printf '\n[%s] %s\n' "$(date -u +%FT%TZ)" "$*"; }

for command in git docker python3; do command -v "$command" >/dev/null 2>&1 || die "Missing command: $command"; done
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is required."
compose_version="$(docker compose version --short | sed 's/^v//')"
minimum_compose_version="2.33.1"
if [[ "$(printf '%s\n' "$minimum_compose_version" "$compose_version" | sort -V | head -n1)" != "$minimum_compose_version" ]]; then
    die "Docker Compose $minimum_compose_version or newer is required (found $compose_version)."
fi
[[ -f .env ]] || { python3 scripts/generate-secrets.py --mode production --env-file .env; die ".env created. Set production domains and TLS certificate paths, then rerun."; }
python3 scripts/generate-secrets.py --mode production --env-file .env
chmod 600 .env 2>/dev/null || true
python3 scripts/validate-production-env.py .env || die "Production environment validation failed."
[[ "$(git branch --show-current)" == "$BRANCH" ]] || die "Checkout $BRANCH before deployment."
[[ -z "$(git status --porcelain)" ]] || die "Working tree is not clean."
git fetch origin "$BRANCH"
git merge-base --is-ancestor HEAD "origin/$BRANCH" || die "Local branch diverged from origin/$BRANCH; refusing deployment."

umask 077
mkdir -p backups
chmod 700 backups
docker compose config --quiet

log "Ensuring PostgreSQL is healthy before deployment"
docker compose up -d --wait --wait-timeout "$WAIT_TIMEOUT" db

log "Creating pre-deploy PostgreSQL backup"
BACKUP_FILE="backups/pre-deploy-$(date -u +%Y%m%dT%H%M%SZ).dump"
TMP_BACKUP="${BACKUP_FILE}.tmp"
trap 'rm -f "$TMP_BACKUP"' EXIT
docker compose exec -T db sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$TMP_BACKUP"
[[ -s "$TMP_BACKUP" ]] || die "Pre-deploy database backup is empty."
docker compose exec -T db pg_restore --list < "$TMP_BACKUP" >/dev/null
mv "$TMP_BACKUP" "$BACKUP_FILE"
chmod 600 "$BACKUP_FILE"
trap - EXIT

PREVIOUS_IMAGE=""
if docker compose ps -q web 2>/dev/null | grep -q .; then
    CONTAINER="$(docker compose ps -q web | head -n1)"
    PREVIOUS_IMAGE="$(docker inspect --format '{{.Image}}' "$CONTAINER")"
    docker image tag "$PREVIOUS_IMAGE" "${PROJECT}-web:rollback"
fi
OLD_HEAD="$(git rev-parse HEAD)"

rollback() {
    local status=$?
    trap - ERR
    if [[ -n "$PREVIOUS_IMAGE" ]]; then
        log "Deployment failed; restoring previous application image"
        docker image tag "${PROJECT}-web:rollback" "$IMAGE_TAG" || true
        docker compose up -d --no-build --wait --wait-timeout 180 web nginx || true
    fi
    log "Failed release: previous source $OLD_HEAD; current source $(git rev-parse HEAD). Database migrations are not rolled back automatically."
    exit "$status"
}
trap rollback ERR

log "Fast-forwarding $BRANCH"
OLD_HEAD="$(git rev-parse HEAD)"
git pull --ff-only origin "$BRANCH"
if [[ "$(git rev-parse HEAD)" != "$OLD_HEAD" ]]; then
    log "Deployment scripts updated; restarting with the latest revision"
    exec "$ROOT/scripts/deploy-vps.sh" "$@"
fi
log "Provisioning restricted PostgreSQL roles"
docker compose exec -T db sh /docker-entrypoint-initdb.d/10-provision-roles.sh
log "Building application, migration, sync, and static-asset images"
docker compose build --pull web migrate collectstatic vk-sync
log "Applying database migrations with the isolated migration role"
docker compose --profile migration run --rm --no-deps migrate
log "Applying least-privilege grants to newly migrated tables"
docker compose exec -T db sh /docker-entrypoint-initdb.d/10-provision-roles.sh
log "Collecting static assets in an isolated one-off container"
docker compose --profile migration run --rm --no-deps collectstatic
log "Starting services and waiting for health checks"
docker compose up -d --remove-orphans --wait --wait-timeout "$WAIT_TIMEOUT"
log "Verifying the Django runtime database role is not privileged"
docker compose exec -T web python scripts/check-runtime-db-role.py
log "Verifying isolated background-worker database roles"
bash scripts/tests/verify-worker-db-roles.sh
log "Checking application and static asset endpoints through Nginx"
python3 - <<'PY'
import runpy
import ssl
import urllib.request
from pathlib import Path

values = runpy.run_path("scripts/validate-production-env.py")["parse"](Path(".env"))
host = values["DJANGO_ALLOWED_HOSTS"].split(",")[0].strip().lstrip(".")
context = ssl._create_unverified_context()
opener = urllib.request.build_opener(
    urllib.request.ProxyHandler({}),
    urllib.request.HTTPSHandler(context=context),
)
for path in ("/healthz/", "/", "/static/css/styles.css"):
    request = urllib.request.Request(
        f"https://127.0.0.1:{values['HTTPS_PORT']}{path}",
        headers={"Host": host},
    )
    with opener.open(request, timeout=15) as response:
        if response.status >= 400:
            raise SystemExit(f"Smoke test failed for {path}: HTTP {response.status}")
PY
trap - ERR
docker compose ps
log "Deployment successful: $(git rev-parse --short HEAD)"
