[CmdletBinding()]
param(
    [ValidateSet("up", "down", "restart", "logs", "ps", "shell", "test", "migrate", "createsuperuser", "makemigrations", "config", "help")]
    [string]$Command = "up",
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ExtraArgs
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Push-Location $Root
try {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        throw "Docker Desktop / Docker CLI не найден."
    }
    docker compose version | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Требуется Docker Compose v2." }

    if (-not (Test-Path ".env.dev")) {
        python scripts/generate-secrets.py --mode dev --env-file .env.dev
        if ($LASTEXITCODE -ne 0) { throw "Не удалось создать .env.dev." }
    }

    $Compose = @("compose", "--env-file", ".env.dev", "-f", "compose.yaml", "-f", "compose.dev.yaml")
    switch ($Command) {
        "up" {
            & docker @Compose up -d --build --wait --wait-timeout 180
            if ($LASTEXITCODE -eq 0) {
                & docker @Compose ps
                Write-Host "Приложение: http://127.0.0.1:8080"
            }
        }
        "down" { & docker @Compose down }
        "restart" { & docker @Compose restart web nginx }
        "logs" { & docker @Compose logs -f --tail=100 @ExtraArgs }
        "ps" { & docker @Compose ps }
        "shell" { & docker @Compose exec web python manage.py shell }
        "test" { & docker @Compose exec web python manage.py test --verbosity 2 }
        "migrate" { & docker @Compose exec web python manage.py migrate }
        "makemigrations" { & docker @Compose exec web python manage.py makemigrations @ExtraArgs }
        "createsuperuser" { & docker @Compose exec web python manage.py createsuperuser }
        "config" { & docker @Compose config }
        "help" {
            Write-Host "Использование: .\scripts\dev.ps1 [up|down|restart|logs|ps|shell|test|migrate|makemigrations|createsuperuser|config]"
            Write-Host "По умолчанию up. URL: http://127.0.0.1:8080"
        }
    }
    if ($LASTEXITCODE -ne 0) { throw "Команда Docker завершилась с кодом $LASTEXITCODE." }
}
finally {
    Pop-Location
}
