# Production-развёртывание Gazprom Kafedra

Для локальной разработки используйте [scripts/README.md](../scripts/README.md). Эта инструкция описывает production на VPS.

## Архитектура

- nginx — reverse proxy и раздача static/media;
- web — Django под Gunicorn;
- db — PostgreSQL 17, без опубликованного наружу порта;
- Docker volumes — PostgreSQL, media и static.

SQLite не поддерживается. Django завершит запуск, если DATABASE_URL отсутствует или указывает на другую СУБД.

## Первый запуск VPS

Установите Docker Engine и Compose plugin. Затем:

```bash
git clone https://github.com/pohib/gazprom-kafedra.git
cd gazprom-kafedra
git switch main
python3 scripts/generate-secrets.py --mode production
```

Отредактируйте .env:
- DJANGO_ALLOWED_HOSTS — публичные домены без схемы;
- DJANGO_CSRF_TRUSTED_ORIGINS — соответствующие HTTPS origins;
- ADMIN_URL — собственный непредсказуемый путь админки;
- DJANGO_DEBUG=false;
- SECURE_SSL_REDIRECT=true;
- SESSION_COOKIE_SECURE=true;
- CSRF_COOKIE_SECURE=true;
- VK_ACCESS_TOKEN — если нужна синхронизация VK.

Django secret key и пароль PostgreSQL создаются генератором отдельно. Генератор принимает пробелы вокруг `=`, дополняет отсутствующие ключи и не заменяет уже заданные секреты. В production он включает безопасные значения DEBUG/cookie/HTTPS и создаёт случайный ADMIN_URL. Реальные домены и HTTPS origins всё равно нужно указать вручную. Не публикуйте .env и не используйте один env между средами.

Запустите production deploy:

```bash
./scripts/deploy-vps.sh
docker compose exec web python manage.py createsuperuser
```

Скрипт валидирует production env, требует чистое рабочее дерево и ветку main, делает fast-forward pull, backup PostgreSQL перед обновлением и Compose up с ожиданием healthchecks. Он не запускает docker compose down и не удаляет volumes.

## Сеть и HTTPS

Nginx по умолчанию опубликован на 127.0.0.1:8080. Перед ним должен работать внешний TLS reverse proxy или туннель, который передаёт исходный Host, X-Forwarded-For и X-Forwarded-Proto. PostgreSQL и Gunicorn доступны только внутри Compose-сети. Существующий Cloudflare Tunnel не управляется deploy-скриптом.

Compose использует сеть 172.30.0.0/24. Если эта подсеть занята на VPS, согласованно поменяйте её в compose.yaml, TRUSTED_PROXY_IPS и nginx/default.conf.

## Обновление

```bash
./scripts/deploy-vps.sh
docker compose ps
docker compose logs --tail=100 web nginx
```

Перед применением новой версии скрипт создаёт backup в backups/pre-deploy-*.sql, если PostgreSQL уже работает. Права каталога — 700, backup — 600. Храните копии также вне VPS. Не удаляйте volumes и не используйте docker compose down -v.

## Резервное копирование и восстановление

Ручной backup:

```bash
mkdir -p backups
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > backups/postgres.sql
```

Для восстановления остановите web/nginx, пересоздайте целевую БД, затем импортируйте SQL backup. Восстановление уничтожает текущее содержимое целевой БД — сначала сохраните отдельную копию.

## Перенос прежней SQLite-базы

Если на старой установке есть реальные данные, до переключения экспортируйте их из старой версии приложения:

```bash
mkdir -p backups
python manage.py dumpdata --natural-foreign --natural-primary \
  --exclude contenttypes --exclude auth.permission --exclude sessions \
  --indent 2 > backups/legacy-data.json
```

Скопируйте fixture в backups/ нового checkout, поднимите PostgreSQL и выполните:

```bash
docker compose exec web python manage.py loaddata /backups/legacy-data.json
```

Перенесите дополнительные файлы старого MEDIA_ROOT в volume media_data и проверьте изображения до переключения публичного трафика. Не удаляйте исходную базу и media до проверки.

## GeoIP

GeoLite2 City необязательна. При необходимости положите GeoLite2-City.mmdb в geoip/ на хосте. Файл не включается в Git или Docker image.
