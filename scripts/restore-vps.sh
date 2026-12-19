#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
die() { echo "ERROR: $*" >&2; exit 1; }
log() { printf '[%s] %s\n' "$(date -u +%FT%TZ)" "$*"; }
command -v docker >/dev/null 2>&1 || die "Docker is required."
[[ $# -eq 1 ]] || die "Usage: $0 backups/file.dump"
FILE="$1"
[[ -f "$FILE" && -s "$FILE" ]] || die "Backup file not found or empty: $FILE"
docker compose config --quiet
docker compose up -d --wait --wait-timeout "${RESTORE_WAIT_TIMEOUT:-180}" db

# Validate the supplied archive before touching the running application.
docker compose exec -T db pg_restore --list < "$FILE" >/dev/null || die "Backup is not a valid PostgreSQL custom-format archive."

# Preserve the current database state so a mistaken restore can be reversed.
umask 077
mkdir -p backups
chmod 700 backups
SAFETY_BACKUP="backups/pre-restore-$(date -u +%Y%m%dT%H%M%SZ).dump"
TMP="${SAFETY_BACKUP}.tmp"
trap 'rm -f "$TMP"' EXIT
log "Creating a safety backup of the current database"
docker compose exec -T db sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$TMP"
[[ -s "$TMP" ]] || die "Safety backup is empty; refusing to restore."
docker compose exec -T db pg_restore --list < "$TMP" >/dev/null
mv "$TMP" "$SAFETY_BACKUP"
chmod 600 "$SAFETY_BACKUP"
trap - EXIT
log "Safety backup verified: $SAFETY_BACKUP"

echo "WARNING: this replaces all data in the configured PostgreSQL database."
read -r -p "Type RESTORE to continue: " CONFIRM
[[ "$CONFIRM" == "RESTORE" ]] || die "Restore cancelled. Safety backup retained at $SAFETY_BACKUP."

docker compose stop web nginx
if ! docker compose exec -T db sh -c 'pg_restore --exit-on-error -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --no-privileges' < "$FILE"; then
    echo "Restore failed. The web and nginx services remain stopped to avoid serving a partially restored database." >&2
    echo "Current pre-restore database archive: $SAFETY_BACKUP" >&2
    echo "To recover, restore that archive with this script after investigating the failure." >&2
    exit 1
fi

docker compose up -d --wait --wait-timeout "${RESTORE_WAIT_TIMEOUT:-240}"
echo "Database restore completed. Safety backup: $SAFETY_BACKUP"
echo "Verify the application and uploaded media; media files are not included in PostgreSQL backups."
