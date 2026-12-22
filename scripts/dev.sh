#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
ENV_FILE=".env.dev"
usage() {
  cat <<'EOF'
Usage: ./scripts/dev.sh [command]
  up              Build and start PostgreSQL, Django dev server and Nginx
  down            Stop containers; preserve volumes
  restart         Restart web and Nginx
  logs            Follow service logs
  ps              Show container status
  shell           Open Django shell
  test            Run Django tests
  migrate         Apply migrations
  makemigrations  Create migrations
  createsuperuser Create an admin user
  config          Validate Compose configuration
Default: up. URL: http://127.0.0.1:8080
EOF
}
COMMAND="${1:-up}"
if [[ "$COMMAND" == "-h" || "$COMMAND" == "--help" || "$COMMAND" == "help" ]]; then
  usage
  exit 0
fi
command -v docker >/dev/null 2>&1 || { echo "Docker not found." >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Docker Compose v2 required." >&2; exit 1; }
if [[ ! -f "$ENV_FILE" ]]; then
  python3 scripts/generate-secrets.py --mode dev --env-file "$ENV_FILE"
fi
export APP_ENV_FILE="$ENV_FILE"
COMPOSE=(docker compose --env-file "$ENV_FILE" -f compose.yaml -f compose.dev.yaml)
case "$COMMAND" in
  up)
    "${COMPOSE[@]}" --profile migration build web migrate collectstatic vk-sync
    "${COMPOSE[@]}" up -d --wait --wait-timeout 180 db
    "${COMPOSE[@]}" exec -T db sh /docker-entrypoint-initdb.d/10-provision-roles.sh
    "${COMPOSE[@]}" --profile migration run --rm --no-deps migrate
    "${COMPOSE[@]}" exec -T db sh /docker-entrypoint-initdb.d/10-provision-roles.sh
    "${COMPOSE[@]}" --profile migration run --rm --no-deps collectstatic
    "${COMPOSE[@]}" up -d --wait --wait-timeout 180
    "${COMPOSE[@]}" ps
    echo "Application: http://127.0.0.1:8080"
    ;;
  down) "${COMPOSE[@]}" down ;;
  restart) "${COMPOSE[@]}" restart web nginx ;;
  logs) "${COMPOSE[@]}" logs -f --tail=100 "${@:2}" ;;
  ps) "${COMPOSE[@]}" ps ;;
  shell) "${COMPOSE[@]}" exec web python manage.py shell ;;
  test) "${COMPOSE[@]}" exec web python manage.py test --verbosity 2 ;;
  migrate)
    "${COMPOSE[@]}" up -d --wait --wait-timeout 180 db
    "${COMPOSE[@]}" --profile migration run --rm --no-deps migrate
    "${COMPOSE[@]}" exec -T db sh /docker-entrypoint-initdb.d/10-provision-roles.sh
    ;;
  makemigrations) "${COMPOSE[@]}" exec web python manage.py makemigrations "${@:2}" ;;
  createsuperuser) "${COMPOSE[@]}" exec web python manage.py createsuperuser ;;
  config) "${COMPOSE[@]}" config ;;
  *) usage >&2; exit 2 ;;
esac
