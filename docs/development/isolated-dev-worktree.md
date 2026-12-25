# Изолированный Docker Compose для отдельного worktree dev

Скрипты scripts/dev.ps1 и scripts/dev.sh всегда используют Compose project name gazprom-kafedra-dev. Это гарантирует отдельные имена контейнеров, сетей и volumes и не затрагивает окружение main. У dev отдельный HTTP-порт 8081; main сохраняет стандартный порт 8080.

При генерации или дополнении .env.dev скрипт устанавливает отдельные диапазоны bridge-сетей:
- frontend: 10.250.30.0/24, адрес Nginx 10.250.30.10;
- backend: 10.250.31.0/24.

В trusted proxy allowlist автоматически заменяется только прежнее значение по умолчанию 172.30.0.10. Любые пользовательские настройки сети, порта и allowlist сохраняются. Если один из новых диапазонов пересекается с локальной LAN, VPN или другой Docker-сетью, достаточно изменить FRONTEND_SUBNET, BACKEND_SUBNET и NGINX_FRONTEND_IP в .env.dev, сохранив IP Nginx внутри frontend subnet, а также обновить TRUSTED_PROXY_IPS тем же IP.

Остановка dev через scripts/dev.ps1 down не удаляет volumes. Не используйте docker compose down -v и не удаляйте сети/volumes main для решения конфликта.
