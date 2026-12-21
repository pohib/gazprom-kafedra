#!/usr/bin/env bash
set -Eeuo pipefail

command -v docker >/dev/null 2>&1 || { echo "Docker is required." >&2; exit 1; }
docker compose exec -T db sh -eu -c "$(cat <<'DB_SCRIPT'
psql --no-psqlrc -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
    -c "DROP TABLE IF EXISTS public._role_upgrade_probe"
psql --no-psqlrc -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
    -c "CREATE TABLE public._role_upgrade_probe (id integer PRIMARY KEY)"

sh /docker-entrypoint-initdb.d/10-provision-roles.sh

owner="$(psql --no-psqlrc -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
    -c "SELECT pg_get_userbyid(relowner) FROM pg_class WHERE relname = '_role_upgrade_probe'")"
[ "$owner" = "$POSTGRES_MIGRATION_USER" ] || {
    echo "Existing public table was not transferred to the migration role." >&2
    exit 1
}

PGPASSWORD="$POSTGRES_APP_PASSWORD" psql --no-psqlrc -h 127.0.0.1 -v ON_ERROR_STOP=1 \
    -U "$POSTGRES_APP_USER" -d "$POSTGRES_DB" \
    -c "INSERT INTO public._role_upgrade_probe (id) VALUES (1)"

if PGPASSWORD="$POSTGRES_APP_PASSWORD" psql --no-psqlrc -h 127.0.0.1 -v ON_ERROR_STOP=1 \
    -U "$POSTGRES_APP_USER" -d "$POSTGRES_DB" \
    -c "ALTER TABLE public._role_upgrade_probe ADD COLUMN runtime_ddl integer" >/dev/null 2>&1; then
    echo "Runtime role unexpectedly has DDL privileges." >&2
    exit 1
fi

PGPASSWORD="$POSTGRES_MIGRATION_PASSWORD" psql --no-psqlrc -h 127.0.0.1 -v ON_ERROR_STOP=1 \
    -U "$POSTGRES_MIGRATION_USER" -d "$POSTGRES_DB" \
    -c "ALTER TABLE public._role_upgrade_probe ADD COLUMN migration_ddl integer"

psql --no-psqlrc -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
    -c "DROP TABLE public._role_upgrade_probe"
DB_SCRIPT
)"
echo "PostgreSQL role upgrade and runtime DML/DDL boundaries verified."
