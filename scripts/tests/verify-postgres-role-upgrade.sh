#!/usr/bin/env bash
set -Eeuo pipefail

docker compose exec -T db sh -s <<'CONTAINER_SCRIPT'
set -eu

psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" <<SQL
CREATE TABLE public._role_upgrade_probe (id BIGSERIAL PRIMARY KEY);
ALTER TABLE public._role_upgrade_probe OWNER TO "$POSTGRES_USER";
ALTER SEQUENCE public._role_upgrade_probe_id_seq OWNER TO "$POSTGRES_USER";
SQL

sh /docker-entrypoint-initdb.d/10-provision-roles.sh

table_owner="$(psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = '_role_upgrade_probe'")"
sequence_owner="$(psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT r.rolname FROM pg_class AS c JOIN pg_namespace AS n ON n.oid = c.relnamespace JOIN pg_roles AS r ON r.oid = c.relowner WHERE n.nspname = 'public' AND c.relname = '_role_upgrade_probe_id_seq'")"

test "$table_owner" = "$POSTGRES_MIGRATION_USER"
test "$sequence_owner" = "$POSTGRES_MIGRATION_USER"
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "DROP TABLE public._role_upgrade_probe"
CONTAINER_SCRIPT
