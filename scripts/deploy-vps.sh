#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
BRANCH="${1:-main}"
die() { echo "Error: $*" >&2; exit 1; }

for command in git docker python3; do
  command -v "$command" >/dev/null 2>&1 || die "Missing command: $command"
done
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 required."

if [[ ! -f .env ]]; then
  python3 scripts/generate-secrets.py --mode production --env-file .env
  die ".env created. Configure production domains and HTTPS settings, then rerun."
fi

python3 - <<'PY'
from pathlib import Path
env = {}
for raw in Path(".env").read_text(encoding="utf-8").splitlines():
    line = raw.strip()
    if line and not line.startswith("#") and "=" in line:
        key, value = line.split("=", 1)
        env[key.strip()] = value.strip().strip('"').strip("'")
for key in ("DJANGO_SECRET_KEY", "POSTGRES_PASSWORD", "DJANGO_ALLOWED_HOSTS"):
    if not env.get(key) or env[key].startswith("replace-with-"):
        raise SystemExit(f"Set {key} in .env")
if env.get("DJANGO_DEBUG", "false").lower() not in {"false", "0", "no"}:
    raise SystemExit("Production requires DJANGO_DEBUG=false")
for key in ("SECURE_SSL_REDIRECT", "SESSION_COOKIE_SECURE", "CSRF_COOKIE_SECURE"):
    if env.get(key, "false").lower() not in {"true", "1", "yes", "on"}:
        raise SystemExit(f"Production requires {key}=true")
hosts = [h.strip() for h in env["DJANGO_ALLOWED_HOSTS"].split(",")]
if not hosts or any(h in {"localhost", "127.0.0.1", "*"} for h in hosts):
    raise SystemExit("DJANGO_ALLOWED_HOSTS must contain real hostnames only")
origins = [v.strip() for v in env.get("DJANGO_CSRF_TRUSTED_ORIGINS", "").split(",") if v.strip()]
if not origins or any(not v.startswith("https://") for v in origins):
    raise SystemExit("DJANGO_CSRF_TRUSTED_ORIGINS must contain HTTPS origins")
if not env.get("ADMIN_URL") or env["ADMIN_URL"].strip("/") == "admin":
    raise SystemExit("Set a non-default ADMIN_URL")
PY

[[ "$(git branch --show-current)" == "$BRANCH" ]] || die "Checkout branch $BRANCH first."
[[ -z "$(git status --porcelain)" ]] || die "Working tree is not clean."
git fetch origin "$BRANCH"
git pull --ff-only origin "$BRANCH"

umask 077
mkdir -p backups
chmod 700 backups
if [[ -n "$(docker compose ps --status running -q db 2>/dev/null || true)" ]]; then
  backup="backups/pre-deploy-$(date -u +%Y%m%dT%H%M%SZ).sql"
  echo "Backing up PostgreSQL to $backup"
  docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$backup"
  [[ -s "$backup" ]] || die "Database backup is empty."
  chmod 600 "$backup"
fi

docker compose config --quiet
docker compose up -d --build --remove-orphans --wait --wait-timeout 240
docker compose ps
echo "Deployment complete. PostgreSQL volumes and external Cloudflare Tunnel were not touched."
