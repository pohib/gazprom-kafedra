#!/bin/sh
set -eu

if [ "${RUN_STARTUP_MIGRATIONS:-true}" = "true" ]; then
    python manage.py migrate --noinput
fi
if [ "${RUN_STARTUP_CACHE_SETUP:-true}" = "true" ]; then
    python manage.py createcachetable --database default
fi
python manage.py collectstatic --noinput

exec "$@"
