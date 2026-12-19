#!/bin/sh
set -eu

python manage.py migrate --noinput
python manage.py createcachetable --database default
python manage.py collectstatic --noinput

exec "$@"
