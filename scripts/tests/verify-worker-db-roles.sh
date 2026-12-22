#!/usr/bin/env bash
set -Eeuo pipefail

docker compose exec -T db sh -eu -c "$(cat <<'DB_SCRIPT'
run_as() {
    role="$1"
    password="$2"
    sql="$3"
    PGPASSWORD="$password" psql --no-psqlrc -h 127.0.0.1 -v ON_ERROR_STOP=1 \
        -U "$role" -d "$POSTGRES_DB" -c "$sql"
}
expect_denied() {
    role="$1"
    password="$2"
    sql="$3"
    if run_as "$role" "$password" "$sql" >/dev/null 2>&1; then
        echo "Unexpected privilege for role $role: $sql" >&2
        exit 1
    fi
}

run_as "$POSTGRES_CLEANUP_USER" "$POSTGRES_CLEANUP_PASSWORD" \
    "SELECT created_at, ip_address FROM public.core_visit LIMIT 0" >/dev/null
run_as "$POSTGRES_CLEANUP_USER" "$POSTGRES_CLEANUP_PASSWORD" \
    "UPDATE public.core_visit SET ip_address = NULL, user_agent = '', session_key = NULL WHERE false" >/dev/null
expect_denied "$POSTGRES_CLEANUP_USER" "$POSTGRES_CLEANUP_PASSWORD" \
    "SELECT city FROM public.core_visit LIMIT 0"
expect_denied "$POSTGRES_CLEANUP_USER" "$POSTGRES_CLEANUP_PASSWORD" \
    "UPDATE public.core_visit SET city = city WHERE false"
expect_denied "$POSTGRES_CLEANUP_USER" "$POSTGRES_CLEANUP_PASSWORD" \
    "SELECT * FROM public.news_news LIMIT 0"

run_as "$POSTGRES_VK_SYNC_USER" "$POSTGRES_VK_SYNC_PASSWORD" \
    "SELECT id, source_id, title, body, date, views, is_published, is_title_edited, is_body_edited, is_images_edited, auto_title_sentences FROM public.news_news LIMIT 0" >/dev/null
run_as "$POSTGRES_VK_SYNC_USER" "$POSTGRES_VK_SYNC_PASSWORD" \
    "SELECT id, news_id, image_url, crop_position FROM public.news_newsimage LIMIT 0" >/dev/null
run_as "$POSTGRES_VK_SYNC_USER" "$POSTGRES_VK_SYNC_PASSWORD" \
    "DELETE FROM public.django_cache WHERE false" >/dev/null
expect_denied "$POSTGRES_VK_SYNC_USER" "$POSTGRES_VK_SYNC_PASSWORD" \
    "SELECT * FROM public.core_visit LIMIT 0"
expect_denied "$POSTGRES_VK_SYNC_USER" "$POSTGRES_VK_SYNC_PASSWORD" \
    "SELECT * FROM public.news_event LIMIT 0"
DB_SCRIPT
)"
echo "Background-worker PostgreSQL permissions verified."
