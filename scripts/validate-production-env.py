#!/usr/bin/env python3
"""Validate a production .env file without printing its values."""
import re
import sys
from pathlib import Path

ASSIGNMENT = re.compile(r"^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$")


def parse(path):
    values = {}
    for number, line in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        match = ASSIGNMENT.match(line)
        if match:
            key, value = match.groups()
            value = value.strip().strip("'").strip('"')
            if key in values:
                raise ValueError(f"Duplicate environment key {key} (line {number})")
            values[key] = value
    return values


def validate(values):
    required = ("DJANGO_SECRET_KEY", "POSTGRES_PASSWORD", "POSTGRES_APP_PASSWORD",
                "POSTGRES_MIGRATION_PASSWORD", "DJANGO_ALLOWED_HOSTS",
                "DJANGO_CSRF_TRUSTED_ORIGINS", "POSTGRES_DB", "POSTGRES_USER",
                "POSTGRES_APP_USER", "POSTGRES_MIGRATION_USER")
    for key in required:
        value = values.get(key, "")
        if not value or value.startswith("replace-with-"):
            raise ValueError(f"Set {key} in .env")
    if len(values["DJANGO_SECRET_KEY"]) < 50:
        raise ValueError("DJANGO_SECRET_KEY must contain at least 50 characters")
    for key in ("POSTGRES_PASSWORD", "POSTGRES_APP_PASSWORD", "POSTGRES_MIGRATION_PASSWORD"):
        if not re.fullmatch(r"[0-9a-f]{64}", values[key]):
            raise ValueError(f"{key} must be a 64-character hexadecimal secret")
    roles = {values[key] for key in ("POSTGRES_USER", "POSTGRES_APP_USER", "POSTGRES_MIGRATION_USER")}
    if len(roles) != 3:
        raise ValueError("PostgreSQL bootstrap, runtime, and migration roles must be distinct")
    passwords = {values[key] for key in ("POSTGRES_PASSWORD", "POSTGRES_APP_PASSWORD", "POSTGRES_MIGRATION_PASSWORD")}
    if len(passwords) != 3:
        raise ValueError("PostgreSQL role passwords must be unique")
    if values.get("CSP_REPORT_ONLY_ENABLED", "false").lower() not in {"true", "1", "yes", "on"}:
        raise ValueError("Production requires CSP_REPORT_ONLY_ENABLED=true")
    if values.get("DJANGO_DEBUG", "false").lower() not in {"false", "0", "no", "off"}:
        raise ValueError("Production requires DJANGO_DEBUG=false")
    for key in ("SECURE_SSL_REDIRECT", "SESSION_COOKIE_SECURE", "CSRF_COOKIE_SECURE"):
        if values.get(key, "false").lower() not in {"true", "1", "yes", "on"}:
            raise ValueError(f"Production requires {key}=true")
    hosts = [x.strip() for x in values["DJANGO_ALLOWED_HOSTS"].split(",")]
    if any(x in {"localhost", "127.0.0.1", "*"} for x in hosts):
        raise ValueError("DJANGO_ALLOWED_HOSTS must contain real hostnames only")
    origins = [x.strip() for x in values["DJANGO_CSRF_TRUSTED_ORIGINS"].split(",") if x.strip()]
    if not origins or any(not x.startswith("https://") for x in origins):
        raise ValueError("DJANGO_CSRF_TRUSTED_ORIGINS must contain HTTPS origins")
    admin = values.get("ADMIN_URL", "").strip("/")
    if not admin or admin == "admin" or not re.fullmatch(r"[A-Za-z0-9_-]+", admin):
        raise ValueError("Set a non-default URL-safe ADMIN_URL")
    required_ports = {
        "HTTP_BIND": "0.0.0.0",
        "HTTP_PORT": "80",
        "HTTPS_BIND": "0.0.0.0",
        "HTTPS_PORT": "443",
    }
    for key, expected in required_ports.items():
        if values.get(key) != expected:
            raise ValueError(f"Production requires {key}={expected}")
    compose_files = values.get("COMPOSE_FILE", "compose.yaml").split(":")
    if "compose.tls.yaml" not in compose_files:
        raise ValueError("Production requires COMPOSE_FILE=compose.yaml:compose.tls.yaml")
    for key in ("TLS_CERTIFICATE_FILE", "TLS_PRIVATE_KEY_FILE"):
        value = values.get(key, "")
        if not value or not Path(value).is_file():
            raise ValueError(f"{key} must point to an existing certificate/key file")


if __name__ == "__main__":
    try:
        validate(parse(Path(sys.argv[1] if len(sys.argv) > 1 else ".env")))
    except (OSError, ValueError) as error:
        print(f"Production environment invalid: {error}", file=sys.stderr)
        raise SystemExit(1)
    print("Production environment is valid; secret values were not displayed.")
