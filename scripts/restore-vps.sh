#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
die() { echo "ERROR: $*" >&2; exit 1; }
[[ $# -eq 1 ]] || die "Usage: $0 backups/file.dump"
FILE="$1"
[[ -f "$FILE" && -s "$FILE" ]] || die "Backup file not found or empty: $FILE"
docker compose config --quiet
echo "WARNING: this replaces all data in the configured PostgreSQL database."
read -r -p "Type RESTORE to continue: " CONFIRM
[[ "$CONFIRM" == "RESTORE" ]] || die "Restore cancelled."
docker compose stop web nginx
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --no-privileges' < "$FILE"
docker compose up -d --wait --wait-timeout 240
echo "Database restore completed. Verify the application and uploaded media."
