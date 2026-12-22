#!/bin/sh
set -eu

: "${POSTGRES_DB:?POSTGRES_DB is required}"
: "${POSTGRES_USER:?POSTGRES_USER is required}"
: "${POSTGRES_APP_USER:?POSTGRES_APP_USER is required}"
: "${POSTGRES_APP_PASSWORD:?POSTGRES_APP_PASSWORD is required}"
: "${POSTGRES_MIGRATION_USER:?POSTGRES_MIGRATION_USER is required}"
: "${POSTGRES_MIGRATION_PASSWORD:?POSTGRES_MIGRATION_PASSWORD is required}"
: "${POSTGRES_CLEANUP_USER:?POSTGRES_CLEANUP_USER is required}"
: "${POSTGRES_CLEANUP_PASSWORD:?POSTGRES_CLEANUP_PASSWORD is required}"
: "${POSTGRES_VK_SYNC_USER:?POSTGRES_VK_SYNC_USER is required}"
: "${POSTGRES_VK_SYNC_PASSWORD:?POSTGRES_VK_SYNC_PASSWORD is required}"

psql --no-psqlrc --set=ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv db_name POSTGRES_DB
\getenv app_user POSTGRES_APP_USER
\getenv app_password POSTGRES_APP_PASSWORD
\getenv migration_user POSTGRES_MIGRATION_USER
\getenv migration_password POSTGRES_MIGRATION_PASSWORD
\getenv cleanup_user POSTGRES_CLEANUP_USER
\getenv cleanup_password POSTGRES_CLEANUP_PASSWORD
\getenv vk_user POSTGRES_VK_SYNC_USER
\getenv vk_password POSTGRES_VK_SYNC_PASSWORD

SELECT format(
    'CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS',
    role_name, role_password
)
FROM (VALUES
    (:'app_user', :'app_password'),
    (:'migration_user', :'migration_password'),
    (:'cleanup_user', :'cleanup_password'),
    (:'vk_user', :'vk_password')
) AS roles(role_name, role_password)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name)
\gexec

SELECT format(
    'ALTER ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS',
    role_name, role_password
)
FROM (VALUES
    (:'app_user', :'app_password'),
    (:'migration_user', :'migration_password'),
    (:'cleanup_user', :'cleanup_password'),
    (:'vk_user', :'vk_password')
) AS roles(role_name, role_password)
\gexec

SELECT format('REVOKE CONNECT, TEMPORARY ON DATABASE %I FROM PUBLIC', :'db_name') \gexec
SELECT format('REVOKE ALL ON DATABASE %I FROM %I', :'db_name', :'app_user') \gexec
SELECT format('REVOKE ALL ON DATABASE %I FROM %I', :'db_name', :'cleanup_user') \gexec
SELECT format('REVOKE ALL ON DATABASE %I FROM %I', :'db_name', :'vk_user') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', :'db_name', :'app_user') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', :'db_name', :'migration_user') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', :'db_name', :'cleanup_user') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', :'db_name', :'vk_user') \gexec
SELECT format('ALTER DATABASE %I OWNER TO %I', :'db_name', :'migration_user') \gexec

REVOKE ALL ON SCHEMA public FROM PUBLIC;
SELECT format('REVOKE ALL ON SCHEMA public FROM %I', :'app_user') \gexec
SELECT format('REVOKE ALL ON SCHEMA public FROM %I', :'cleanup_user') \gexec
SELECT format('REVOKE ALL ON SCHEMA public FROM %I', :'vk_user') \gexec
SELECT format('ALTER SCHEMA public OWNER TO %I', :'migration_user') \gexec
SELECT format('GRANT USAGE ON SCHEMA public TO %I', :'app_user') \gexec
SELECT format('GRANT USAGE ON SCHEMA public TO %I', :'cleanup_user') \gexec
SELECT format('GRANT USAGE ON SCHEMA public TO %I', :'vk_user') \gexec

SELECT format('REVOKE %I FROM %I', granted.rolname, member.rolname)
FROM pg_auth_members AS membership
JOIN pg_roles AS granted ON granted.oid = membership.roleid
JOIN pg_roles AS member ON member.oid = membership.member
WHERE member.rolname IN (:'app_user', :'migration_user', :'cleanup_user', :'vk_user')
\gexec

SELECT set_config('app.migration_user', :'migration_user', false);

DO $$
DECLARE
    object_record record;
    target_owner text := current_setting('app.migration_user');
BEGIN
    FOR object_record IN
        SELECT schemaname, tablename FROM pg_tables WHERE schemaname = 'public'
    LOOP
        EXECUTE format('ALTER TABLE %I.%I OWNER TO %I',
            object_record.schemaname, object_record.tablename, target_owner);
    END LOOP;
    FOR object_record IN
        SELECT schemaname, sequencename FROM pg_sequences WHERE schemaname = 'public'
    LOOP
        EXECUTE format('ALTER SEQUENCE %I.%I OWNER TO %I',
            object_record.schemaname, object_record.sequencename, target_owner);
    END LOOP;
    FOR object_record IN
        SELECT schemaname, viewname FROM pg_views WHERE schemaname = 'public'
    LOOP
        EXECUTE format('ALTER VIEW %I.%I OWNER TO %I',
            object_record.schemaname, object_record.viewname, target_owner);
    END LOOP;
    FOR object_record IN
        SELECT n.nspname, c.relname
        FROM pg_class AS c JOIN pg_namespace AS n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'm'
    LOOP
        EXECUTE format('ALTER MATERIALIZED VIEW %I.%I OWNER TO %I',
            object_record.nspname, object_record.relname, target_owner);
    END LOOP;
END
$$;

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM :"app_user";
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM :"app_user";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"app_user";
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO :"app_user";

ALTER DEFAULT PRIVILEGES FOR ROLE :"migration_user" IN SCHEMA public
    REVOKE ALL ON TABLES FROM :"app_user";
ALTER DEFAULT PRIVILEGES FOR ROLE :"migration_user" IN SCHEMA public
    REVOKE ALL ON SEQUENCES FROM :"app_user";
ALTER DEFAULT PRIVILEGES FOR ROLE :"migration_user" IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app_user";
ALTER DEFAULT PRIVILEGES FOR ROLE :"migration_user" IN SCHEMA public
    GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO :"app_user";

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM :"cleanup_user";
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM :"cleanup_user";
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM :"vk_user";
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM :"vk_user";

SELECT format(
    'GRANT SELECT (created_at, ip_address), UPDATE (ip_address, user_agent, session_key) ON TABLE public.core_visit TO %I',
    :'cleanup_user'
)
WHERE to_regclass('public.core_visit') IS NOT NULL
\gexec

SELECT format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.news_news, public.news_newsimage TO %I', :'vk_user')
WHERE to_regclass('public.news_news') IS NOT NULL
  AND to_regclass('public.news_newsimage') IS NOT NULL
\gexec

SELECT format('GRANT USAGE, SELECT ON SEQUENCE public.news_news_id_seq, public.news_newsimage_id_seq TO %I', :'vk_user')
WHERE to_regclass('public.news_news_id_seq') IS NOT NULL
  AND to_regclass('public.news_newsimage_id_seq') IS NOT NULL
\gexec

SELECT format('GRANT SELECT (cache_key) ON TABLE public.django_cache TO %I', :'vk_user')
WHERE to_regclass('public.django_cache') IS NOT NULL
\gexec

SELECT format('GRANT DELETE ON TABLE public.django_cache TO %I', :'vk_user')
WHERE to_regclass('public.django_cache') IS NOT NULL
\gexec

ALTER ROLE :"app_user" SET search_path = public;
ALTER ROLE :"migration_user" SET search_path = public;
ALTER ROLE :"cleanup_user" SET search_path = public;
ALTER ROLE :"vk_user" SET search_path = public;
SQL
