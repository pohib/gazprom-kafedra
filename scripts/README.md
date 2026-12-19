# Скрипты разработки и развёртывания

Все команды запускаются из корня репозитория. Требуются Docker Engine, Docker Compose v2 и Python 3.

## Генерация секретов

Создать production env:

```bash
python3 scripts/generate-secrets.py --mode production
```

Создать отдельный env для локальной разработки:

```bash
python3 scripts/generate-secrets.py --mode dev --env-file .env.dev
```

Генератор копирует .env.example, понимает записи вида KEY=value и KEY = value, самостоятельно добавляет отсутствующие ключи, заменяет пустые/шаблонные секреты и сохраняет уже заданные секреты. Для production автоматически включает DEBUG=false, HTTPS redirect и secure cookies, а стандартный ADMIN_URL заменяет случайным путём. Секреты не печатаются. На Unix выставляются права 600; в Windows дополнительно ограничьте доступ к файлу через NTFS ACL. Не коммитьте .env или .env.dev.

## Разработка

Windows PowerShell: `./scripts/dev.ps1 up` (остальные команды аналогичны Bash-скрипту).

```bash
./scripts/dev.sh up
```

Открыть http://127.0.0.1:8080. Полный стек работает в контейнерах: PostgreSQL, Django runserver и Nginx. Код подключён отдельными bind mounts (production .env не монтируется); .env.dev отделён от production .env.

```bash
./scripts/dev.sh logs
./scripts/dev.sh test
./scripts/dev.sh shell
./scripts/dev.sh createsuperuser
./scripts/dev.sh down
```

down останавливает контейнеры, но сохраняет PostgreSQL и media volumes. Не используйте down -v.

## Production на VPS

1. Установите Docker Engine и Compose plugin.
2. Клонируйте репозиторий и перейдите на main.
3. Создайте env:

```bash
git clone https://github.com/pohib/gazprom-kafedra.git
cd gazprom-kafedra
git switch main
python3 scripts/generate-secrets.py --mode production
```

4. Заполните в .env реальные DJANGO_ALLOWED_HOSTS, DJANGO_CSRF_TRUSTED_ORIGINS (только HTTPS), уникальный ADMIN_URL, VK_ACCESS_TOKEN (если нужен). Убедитесь, что DJANGO_DEBUG=false, SECURE_SSL_REDIRECT=true, SESSION_COOKIE_SECURE=true и CSRF_COOKIE_SECURE=true.
5. Запустите:

```bash
./scripts/deploy-vps.sh
```

Скрипт проверяет production-конфигурацию, чистоту рабочей копии и ветку, выполняет fast-forward pull, делает SQL backup работающей БД перед обновлением, пересобирает и запускает Compose с ожиданием healthchecks. Он не выполняет down, не удаляет volumes и не трогает внешний TLS reverse proxy или Cloudflare Tunnel.

По умолчанию Nginx слушает 127.0.0.1:8080. Существующий HTTPS reverse proxy/tunnel должен направлять трафик на этот адрес и передавать исходный Host, X-Forwarded-For и X-Forwarded-Proto. Не публикуйте PostgreSQL или Gunicorn напрямую.

Для первичного запуска создайте администратора:

```bash
docker compose exec web python manage.py createsuperuser
```

Backup перед каждым обновлением сохраняется в backups/pre-deploy-*.sql с правами 600. Переносите копии на отдельное защищённое хранилище: каталог на том же VPS не защищает от потери сервера.
