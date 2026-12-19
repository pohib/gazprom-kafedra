# Развёртывание Gazprom Kafedra через Docker Compose

## Архитектура

- nginx — отдельный контейнер reverse proxy, отдаёт static/media.
- web — Django под Gunicorn, отдельный контейнер.
- db — PostgreSQL 17, отдельный контейнер без опубликованного наружу порта.
- Docker volumes — постоянное хранение PostgreSQL, media и static.

SQLite не является допустимой базой ни для production, ни для локального запуска.
Django завершит запуск с понятной ошибкой, если PostgreSQL DATABASE_URL отсутствует
или указывает на другую СУБД.

## 1. Подготовка сервера

Установить Docker Engine и Docker Compose plugin. Склонировать репозиторий:

    git clone https://github.com/pohib/gazprom-kafedra.git
    cd gazprom-kafedra
    cp .env.example .env
    mkdir -p geoip backups

Сгенерировать секреты:

    python3 -c "import secrets; print(secrets.token_urlsafe(64))"
    openssl rand -hex 32

Первое значение записать в DJANGO_SECRET_KEY, второе — в POSTGRES_PASSWORD.
Не использовать один секрет для Django и PostgreSQL. Пароль PostgreSQL генерировать
в hex-формате, чтобы его можно было безопасно включить в DATABASE_URL.

## 2. Настройка .env

Для production заполнить как минимум:

    DJANGO_SECRET_KEY=<уникальный случайный ключ>
    DJANGO_DEBUG=false
    DJANGO_ALLOWED_HOSTS=example.com,www.example.com
    DJANGO_CSRF_TRUSTED_ORIGINS=https://example.com,https://www.example.com
    ADMIN_URL=<свой-путь-админки>/
    POSTGRES_DB=gazprom_kafedra
    POSTGRES_USER=gazprom_kafedra
    POSTGRES_PASSWORD=<случайный hex-пароль>
    VK_GROUP_ID=218299724
    VK_ACCESS_TOKEN=<токен-сообщества>
    VK_API_VERSION=5.131
    SECURE_SSL_REDIRECT=true
    SESSION_COOKIE_SECURE=true
    CSRF_COOKIE_SECURE=true
    HTTP_BIND=127.0.0.1
    HTTP_PORT=8080

Если VK API не используется, VK_ACCESS_TOKEN можно оставить пустым: сайт покажет
новости, сохранённые в PostgreSQL. Не публиковать .env и не передавать его в Git.

## 3. Запуск

    docker compose config
    docker compose up -d --build
    docker compose ps
    docker compose logs -f db web nginx

Контейнер web ждёт успешного healthcheck PostgreSQL, затем автоматически выполняет
migrate, создаёт общую таблицу PostgreSQL-кэша, выполняет collectstatic и запускает
Gunicorn. Nginx запускается после healthcheck web. Порты Gunicorn и PostgreSQL доступны только внутри Compose-сети.

По умолчанию Nginx опубликован на 127.0.0.1:8080. Это сделано намеренно: перед ним
должен находиться TLS-терминатор (например, существующий внешний reverse proxy или
туннель). Он должен передавать исходный Host, X-Forwarded-For и X-Forwarded-Proto.
Контейнерный Nginx доверяет этим заголовкам только от Docker gateway 172.30.0.1,
а Django — только от Nginx-контейнера 172.30.0.10.
Если подсеть 172.30.0.0/24 уже занята на сервере, поменять её в compose.yaml,
а также синхронно обновить адрес Nginx в TRUSTED_PROXY_IPS и trusted gateway в
nginx/default.conf.

Для проверки приложения без внешнего TLS-терминатора временно установите
SECURE_SSL_REDIRECT=false, SESSION_COOKIE_SECURE=false и CSRF_COOKIE_SECURE=false.
Не оставлять такие значения на публичном production-сайте.

Создать администратора:

    docker compose exec web python manage.py createsuperuser

## 4. Однократный перенос старой SQLite-базы

Если на действующем сервере ещё есть SQLite-база с реальными данными, сначала сделайте
её резервную копию. До переключения на новую версию приложения выполните экспорт
из старого рабочего окружения (где ещё доступна прежняя версия проекта и SQLite):

    mkdir -p backups
    python manage.py dumpdata --natural-foreign --natural-primary \
      --exclude contenttypes --exclude auth.permission --exclude sessions \
      --indent 2 > backups/legacy-data.json

Скопируйте fixture в каталог backups/ нового checkout, затем запустите Compose:

    docker compose up -d --build
    docker compose exec web python manage.py loaddata /backups/legacy-data.json

Миграции PostgreSQL выполняются entrypoint автоматически до запуска Gunicorn.
Проверьте количество записей и вход в админку до переключения публичного трафика.
Файлы из старого MEDIA_ROOT, которых нет в репозитории, также нужно перенести в
volume media_data; не удаляйте старый каталог media до проверки изображений и
загрузок на новом сайте. Существующие media-файлы, включённые в образ, копируются
Docker в новый пустой volume при первом подключении. Дополнительные старые файлы
можно скопировать после запуска web:

    docker compose cp /path/to/old-media/. web:/app/media/

Если база уже была переведена на PostgreSQL, этот шаг пропустить.

## 5. Обновление

    git pull --ff-only
    docker compose up -d --build
    docker compose ps
    docker compose logs --tail=100 web nginx

Не выполнять docker compose down -v: это удаляет PostgreSQL и media volumes.

## 6. Резервное копирование и восстановление

Создать SQL backup:

    mkdir -p backups
    docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' \
      > "backups/postgres-$(date +%F-%H%M%S).sql"

Перед восстановлением остановить приложение и пересоздать целевую БД (все текущие
данные этой БД будут удалены; сначала обязательно сохранить отдельный backup):

    docker compose stop web nginx
    docker compose exec -T db sh -c 'dropdb --if-exists -U "$POSTGRES_USER" "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
    cat backups/postgres.sql | docker compose exec -T db \
      sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" "$POSTGRES_DB"'
    docker compose start web nginx

Хранить резервные копии вне репозитория и отдельно от Docker volumes. Каталог
backups/ исключён из Git.

## 7. GeoIP

GeoLite2 City необязательна. При необходимости положить файл
GeoLite2-City.mmdb в geoip/ на хосте. Каталог монтируется в web-контейнер
только для чтения; сама база не включается в Git или Docker image.
