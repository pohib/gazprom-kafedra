# Развёртывание Gazprom Kafedra

Инструкция для Linux-сервера с systemd, Gunicorn и Nginx. Приложение размещается в
`/srv/gazprom-kafedra`, Gunicorn слушает только loopback-интерфейс
`127.0.0.1:8000`.

## 1. Подготовить приложение

Установить системные пакеты (Debian/Ubuntu):

```bash
sudo apt update
sudo apt install -y python3 python3-venv python3-pip nginx
sudo useradd --system --create-home --home-dir /srv/gazprom-kafedra --shell /usr/sbin/nologin gazprom
sudo install -d -o gazprom -g www-data /srv/gazprom-kafedra
sudo install -d -o gazprom -g www-data /var/lib/gazprom-kafedra
```

Разместить код проекта в `/srv/gazprom-kafedra`, затем:

```bash
cd /srv/gazprom-kafedra
sudo -u gazprom python3 -m venv .venv
sudo -u gazprom .venv/bin/pip install --upgrade pip
sudo -u gazprom .venv/bin/pip install -r requirements.txt
# Перенести существующую SQLite-базу из репозитория в постоянный каталог,
# если это первый перенос. Не перезаписывать уже существующую рабочую БД.
if [ -f db.sqlite3 ] && [ ! -f /var/lib/gazprom-kafedra/db.sqlite3 ]; then
  sudo install -o gazprom -g www-data -m 0640 db.sqlite3 /var/lib/gazprom-kafedra/db.sqlite3
fi
sudo -u gazprom mkdir -p media staticfiles geoip
```

Создать `.env` с реальными значениями (не коммитить файл):

```dotenv
SECRET_KEY=replace-with-a-long-random-secret
DEBUG=False
ALLOWED_HOSTS=example.com,www.example.com
CSRF_TRUSTED_ORIGINS=https://example.com,https://www.example.com
VK_ACCESS_TOKEN=your-vk-community-token
VK_GROUP_ID=your-community-id
VK_API_VERSION=5.131
DATABASE_URL=sqlite:////var/lib/gazprom-kafedra/db.sqlite3
```

Если нужна геолокация посетителей, отдельно получите актуальную базу GeoLite2 City у MaxMind
и разместите `GeoLite2-City.mmdb` в `geoip/`. Не добавляйте эту базу в Git: она крупная,
обновляется отдельно и распространяется на условиях MaxMind. Без файла геолокация
просто будет отображаться как «Не определено».

Для существующего сервера перенесите базу до обновления кода: после удаления
`db.sqlite3` из Git следующий `git pull` уберёт отслеживаемый файл из рабочей копии.
Убедитесь, что актуальная база сохранена в `/var/lib/gazprom-kafedra/` и что
`DATABASE_URL` указывает именно на неё. Сначала сделайте резервную копию.

Подготовить базу и статику:

```bash
sudo -u gazprom .venv/bin/python manage.py migrate
sudo -u gazprom .venv/bin/python manage.py collectstatic --noinput
```

## 2. Запустить Gunicorn через systemd

Создать `/etc/systemd/system/gazprom-kafedra.service`:

```ini
[Unit]
Description=Gazprom Kafedra Django application
After=network.target

[Service]
Type=simple
User=gazprom
Group=www-data
WorkingDirectory=/srv/gazprom-kafedra
EnvironmentFile=/srv/gazprom-kafedra/.env
ExecStart=/srv/gazprom-kafedra/.venv/bin/gunicorn --workers 3 --bind 127.0.0.1:8000 --access-logfile - --error-logfile - myproject.wsgi:application
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Включить сервис:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now gazprom-kafedra
sudo systemctl status gazprom-kafedra
```

## 3. Подключить Nginx

Скопировать конфигурацию из репозитория:

```bash
sudo cp deploy/nginx/gazprom-kafedra.conf /etc/nginx/sites-available/gazprom-kafedra
sudo ln -s /etc/nginx/sites-available/gazprom-kafedra /etc/nginx/sites-enabled/gazprom-kafedra
sudo nginx -t
sudo systemctl reload nginx
```

В конфигурации при необходимости изменить `server_name` и пути к `staticfiles` и
`media`. Для прямого публичного размещения включить HTTPS (например, Certbot с
плагином Nginx). При TLS-терминации на Cloudflare или внешнем балансировщике он
должен передавать `X-Forwarded-Proto: https`; конфигурация сохраняет этот заголовок
для Django. По умолчанию Nginx принимает `X-Forwarded-Proto` только от loopback;
если TLS завершается на внешнем балансировщике, добавьте его доверенные CIDR в блок
`geo $trusted_proxy` конфигурации Nginx. Не разрешайте этот заголовок от произвольных
клиентов. Заголовки Host и X-Forwarded-Host приложение получает от Nginx, а не
напрямую от клиента. В production при `DEBUG=False` Django включает HTTPS redirect.

## 4. Обновление

```bash
cd /srv/gazprom-kafedra
git pull --ff-only
sudo -u gazprom .venv/bin/pip install -r requirements.txt
sudo -u gazprom .venv/bin/python manage.py migrate
sudo -u gazprom .venv/bin/python manage.py collectstatic --noinput
sudo systemctl restart gazprom-kafedra
sudo nginx -t && sudo systemctl reload nginx
```

Логи приложения: `journalctl -u gazprom-kafedra -f`.
Логи Nginx: `/var/log/nginx/gazprom-kafedra.access.log` и
`/var/log/nginx/gazprom-kafedra.error.log`.
