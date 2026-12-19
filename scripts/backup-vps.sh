#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
command -v docker >/dev/null 2>&1 || { echo "Docker is required." >&2; exit 1; }
docker compose config --quiet
docker compose up -d --wait --wait-timeout "${BACKUP_WAIT_TIMEOUT:-180}" db
umask 077
mkdir -p backups
chmod 700 backups
FILE="${1:-backups/postgres-$(date -u +%Y%m%dT%H%M%SZ).dump}"
[[ ! -e "$FILE" ]] || { echo "Refusing to overwrite $FILE" >&2; exit 1; }
mkdir -p "$(dirname "$FILE")"
TMP="${FILE}.tmp"
trap 'rm -f "$TMP"' EXIT
docker compose exec -T db sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$TMP"
[[ -s "$TMP" ]] || { echo "Backup is empty." >&2; exit 1; }
docker compose exec -T db pg_restore --list < "$TMP" >/dev/null
mv "$TMP" "$FILE"
chmod 600 "$FILE"
trap - EXIT
echo "PostgreSQL backup created and archive-verified: $FILE"
