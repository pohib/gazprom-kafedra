[CmdletBinding()]
param(
    [ValidateSet("up", "down", "restart", "logs", "ps", "shell", "test", "migrate", "createsuperuser", "makemigrations", "config", "help")]
    [string]$Command = "up",
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ExtraArgs
)
$ErrorActionPreference = "Stop"
if ($Command -eq "help") {
    Write-Host "Использование: .\\scripts\\dev.ps1 [up|down|restart|logs|ps|shell|test|migrate|makemigrations|createsuperuser|config]"
    Write-Host "По умолчанию up. URL: http://127.0.0.1:8081"
    return
}
$Root = Split-Path -Parent $PSScriptRoot
Push-Location $Root
$PreviousAppEnvFile = $env:APP_ENV_FILE
try {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw "Docker Desktop / Docker CLI не найден." }
    docker compose version | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Требуется Docker Compose v2." }
    # Keep existing local secrets stable while adding any newly required variables.
    python scripts/generate-secrets.py --mode dev --env-file .env.dev
    if ($LASTEXITCODE -ne 0) { throw "Не удалось подготовить .env.dev." }
    $env:APP_ENV_FILE = ".env.dev"
    $Compose = @("compose", "--project-name", "gazprom-kafedra-dev", "--env-file", ".env.dev", "-f", "compose.yaml", "-f", "compose.dev.yaml")
    switch ($Command) {
        "up" {
            & docker @Compose --profile migration build web migrate collectstatic vk-sync
            if ($LASTEXITCODE -ne 0) { throw "Не удалось собрать образы." }
            & docker @Compose up -d --wait --wait-timeout 180 db
            if ($LASTEXITCODE -ne 0) { throw "Не удалось запустить PostgreSQL." }
            & docker @Compose exec -T db sh /docker-entrypoint-initdb.d/10-provision-roles.sh
            if ($LASTEXITCODE -ne 0) { throw "Не удалось подготовить роли PostgreSQL." }
            & docker @Compose --profile migration run --rm --no-deps migrate
            if ($LASTEXITCODE -ne 0) { throw "Не удалось выполнить миграции." }
            & docker @Compose exec -T db sh /docker-entrypoint-initdb.d/10-provision-roles.sh
            if ($LASTEXITCODE -ne 0) { throw "Не удалось выдать права фоновым ролям." }
            & docker @Compose --profile migration run --rm --no-deps collectstatic
            if ($LASTEXITCODE -ne 0) { throw "Не удалось собрать статические файлы." }
            & docker @Compose up -d --wait --wait-timeout 180
            if ($LASTEXITCODE -ne 0) { throw "Не удалось запустить приложение." }
            & docker @Compose ps
            if ($LASTEXITCODE -ne 0) { throw "Не удалось получить статус контейнеров." }
            Write-Host "Приложение: http://127.0.0.1:8081"
        }
        "down" { & docker @Compose down }
        "restart" { & docker @Compose restart web nginx }
        "logs" { & docker @Compose logs -f --tail=100 @ExtraArgs }
        "ps" { & docker @Compose ps }
        "shell" { & docker @Compose exec web python manage.py shell }
        "test" { & docker @Compose exec web python manage.py test --verbosity 2 }
        "migrate" {
            & docker @Compose up -d --wait --wait-timeout 180 db
            if ($LASTEXITCODE -ne 0) { throw "Не удалось запустить PostgreSQL." }
            & docker @Compose --profile migration run --rm --no-deps migrate
            if ($LASTEXITCODE -ne 0) { throw "Не удалось выполнить миграции." }
            & docker @Compose exec -T db sh /docker-entrypoint-initdb.d/10-provision-roles.sh
            if ($LASTEXITCODE -ne 0) { throw "Не удалось обновить права фоновых ролей." }
        }
        "makemigrations" { & docker @Compose exec web python manage.py makemigrations @ExtraArgs }
        "createsuperuser" { & docker @Compose exec web python manage.py createsuperuser }
        "config" { & docker @Compose config }
    }
    if ($LASTEXITCODE -ne 0) { throw "Команда Docker завершилась с кодом $LASTEXITCODE." }
}
finally {
    if ($null -eq $PreviousAppEnvFile) { Remove-Item Env:APP_ENV_FILE -ErrorAction SilentlyContinue }
    else { $env:APP_ENV_FILE = $PreviousAppEnvFile }
    Pop-Location
}
