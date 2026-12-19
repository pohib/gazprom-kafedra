# Сайт базовой кафедры Газпром ВНИИГАЗ — ТИУ

Django-сайт кафедры: информация о кафедре, учебном плане, поступлении, событиях, календаре мероприятий, достижениях, выпускниках и партнёрах.

## Стек

- Python 3.12
- Django 5.2
- PostgreSQL 17 — единственная поддерживаемая СУБД
- Docker Compose: Django + Gunicorn, Nginx и PostgreSQL
- VK API для синхронизации новостей сообщества

SQLite не используется и не поддерживается.

## Быстрый запуск

Для локальной разработки (первый запуск автоматически создаёт .env.dev и секреты):

```bash
./scripts/dev.sh up
```

Откройте http://127.0.0.1:8080. Команды для логов, тестов, Django shell и остановки:

```bash
./scripts/dev.sh logs
./scripts/dev.sh test
./scripts/dev.sh shell
./scripts/dev.sh down
```

В Windows PowerShell используйте `./scripts/dev.ps1 up`; в Linux/macOS — Bash-скрипт выше.

Для создания production env с секретами (в том числе если `.env` уже существует, но в нём отсутствуют обязательные ключи):

```bash
python3 scripts/generate-secrets.py --mode production
```

Инструкция по первому развёртыванию и обновлению VPS: [scripts/README.md](scripts/README.md) и [deploy/README.md](deploy/README.md).

## Данные и резервное копирование

PostgreSQL, пользовательские media и собранная статика хранятся в Docker volumes. Обычный docker compose down не удаляет данные. Не используйте docker compose down -v для штатного обновления: команда удаляет volumes базы и media.

Резервная копия PostgreSQL:

```bash
mkdir -p backups
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > backups/postgres.sql
```

## Проверки

```bash
docker compose config
docker compose exec web python manage.py check
docker compose exec web python manage.py makemigrations --check --dry-run
docker compose exec web python manage.py test --verbosity 2
```

CI проверяет Django на PostgreSQL, миграции, SAST, зависимости, секреты, Docker Compose и Nginx.
