#!/bin/sh
set -eu

if [ "${DROP_PRIVILEGES:-false}" = "true" ] && [ "$(id -u)" = "0" ]; then
    MEDIA_DIR="${MEDIA_ROOT:-/app/media}"
    mkdir -p "$MEDIA_DIR"
    chown app:app "$MEDIA_DIR"
    exec gosu app "$0" "$@"
fi

if [ "${RUN_STARTUP_MIGRATIONS:-true}" = "true" ]; then
    python manage.py migrate --noinput
fi
if [ "${RUN_STARTUP_CACHE_SETUP:-true}" = "true" ]; then
    python manage.py createcachetable --database default
fi
if [ "${RUN_COLLECTSTATIC:-true}" = "true" ]; then
    python manage.py collectstatic --noinput
fi

exec "$@"
