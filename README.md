# Сайт базовой кафедры Газпром ВНИИГАЗ — ТИУ

Django-сайт кафедры: информация о кафедре, учебном плане, поступлении, событиях,
календаре мероприятий, достижениях, выпускниках и партнёрах.

## Стек

- Python 3.12
- Django 5.2
- PostgreSQL 17 — единственная поддерживаемая СУБД
- Docker Compose: Django + Gunicorn, Nginx и PostgreSQL
- VK API для синхронизации новостей сообщества

SQLite не используется и не поддерживается.

## Запуск

    cp .env.example .env

Заполнить .env: задать уникальный DJANGO_SECRET_KEY, длинный случайный
POSTGRES_PASSWORD, параметры домена и при необходимости VK-токен.

Сгенерировать значения можно так:

    python -c "import secrets; print(secrets.token_urlsafe(64))"
    openssl rand -hex 32

Запуск всех сервисов:

    docker compose up -d --build
    docker compose ps
    docker compose logs -f web nginx db

Django-контейнер при старте ожидает готовности PostgreSQL, применяет миграции,
создаёт общую PostgreSQL-таблицу кэша, собирает статику и запускает Gunicorn. Nginx работает в отдельном контейнере и
раздаёт static/media, проксируя динамические запросы в Gunicorn.

По умолчанию Nginx доступен на 127.0.0.1:8080. Для публичного HTTPS используйте
TLS-терминатор перед этим портом и настройте в .env доверенный домен,
DJANGO_CSRF_TRUSTED_ORIGINS, SECURE_SSL_REDIRECT=true,
SESSION_COOKIE_SECURE=true и CSRF_COOKIE_SECURE=true.

Создать администратора:

    docker compose exec web python manage.py createsuperuser

## Данные и резервное копирование

PostgreSQL, пользовательские media и собранная статика хранятся в Docker volumes.
Обычный docker compose down не удаляет данные. Не используйте docker compose down -v
для штатного обновления: эта команда удалит базу и media volumes.

Резервная копия PostgreSQL:

    mkdir -p backups
    docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > backups/postgres.sql

## Проверки

    docker compose config
    docker compose exec web python manage.py check
    docker compose exec web python manage.py makemigrations --check --dry-run
    docker compose exec web python manage.py test --verbosity 2

CI запускает Django-тесты на PostgreSQL, проверяет миграции, SAST, зависимости,
секреты, Docker Compose и конфигурацию Nginx.

## Конфигурация

Все параметры приложения и инфраструктуры описаны в .env.example.
Реальный .env, резервные копии, GeoIP-база и runtime-данные в Git не добавляются.
Подробная инструкция по развёртыванию и переносу данных — deploy/README.md.
