# Сайт базовой кафедры Газпром ВНИИГАЗ — ТИУ

Django-сайт кафедры: информация о кафедре, учебном плане, поступлении, событиях,
календаре мероприятий, достижениях, выпускниках и партнёрах.

## Стек

- Python 3.11+
- Django 5.2 LTS
- SQLite по умолчанию для локальной разработки; production-БД задаётся через `DATABASE_URL`
- Gunicorn + Nginx для production
- WhiteNoise для раздачи статики как fallback
- VK API для синхронизации новостей сообщества

## Локальный запуск

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
python manage.py migrate
python manage.py runserver
```

Перед запуском заполнить `.env`: секретный ключ Django и параметры VK API.
Для локальной разработки оставьте `DEBUG=True`. В production используйте PostgreSQL
или SQLite в постоянном каталоге вне репозитория; не храните рабочую БД в Git.

## Проверки

```bash
python manage.py check
python manage.py makemigrations --check --dry-run
python manage.py test --verbosity 2
```

GitHub Actions автоматически выполняет тесты на Python 3.11/3.12, Django checks,
проверку миграций, SAST (Bandit + Semgrep), аудит зависимостей (pip-audit + Trivy), проверку
секретов, линтинг и проверку синтаксиса Nginx.

## Production

Пошаговое развёртывание Gunicorn + systemd + Nginx описано в
[`deploy/README.md`](deploy/README.md). Готовая конфигурация Nginx находится в
[`deploy/nginx/gazprom-kafedra.conf`](deploy/nginx/gazprom-kafedra.conf).

## Переменные окружения

См. [`.env.example`](.env.example). Реальный `.env` не добавлять в Git.
