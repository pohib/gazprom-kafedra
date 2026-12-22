#!/usr/bin/env python3
"""Validate a production .env file without printing its values."""
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

ASSIGNMENT = re.compile(r"^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$")
IDENTIFIER = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,62}$")
HOSTNAME = re.compile(r"^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?))*$")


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


def _is_true(value):
    return value.strip().lower() in {"true", "1", "yes", "on"}


def _is_false(value):
    return value.strip().lower() in {"false", "0", "no", "off"}


def validate(values):
    required = (
        "DJANGO_SECRET_KEY",
        "DJANGO_ALLOWED_HOSTS",
        "DJANGO_CSRF_TRUSTED_ORIGINS",
        "POSTGRES_DB",
        "POSTGRES_USER",
        "POSTGRES_PASSWORD",
        "POSTGRES_APP_USER",
        "POSTGRES_APP_PASSWORD",
        "POSTGRES_MIGRATION_USER",
        "POSTGRES_MIGRATION_PASSWORD",
        "POSTGRES_CLEANUP_USER",
        "POSTGRES_CLEANUP_PASSWORD",
        "POSTGRES_VK_SYNC_USER",
        "POSTGRES_VK_SYNC_PASSWORD",
        "ADMIN_URL",
        "TLS_CERTIFICATE_FILE",
        "TLS_PRIVATE_KEY_FILE",
    )
    for key in required:
        value = values.get(key, "")
        if not value or value.startswith("replace-with-"):
            raise ValueError(f"Set {key} in .env")

    if len(values["DJANGO_SECRET_KEY"]) < 50:
        raise ValueError("DJANGO_SECRET_KEY must contain at least 50 characters")

    for key in ("POSTGRES_DB", "POSTGRES_USER", "POSTGRES_APP_USER", "POSTGRES_MIGRATION_USER"):
        if not IDENTIFIER.fullmatch(values[key]):
            raise ValueError(f"{key} must be a simple PostgreSQL identifier")

    role_keys = ("POSTGRES_USER", "POSTGRES_APP_USER", "POSTGRES_MIGRATION_USER", "POSTGRES_CLEANUP_USER", "POSTGRES_VK_SYNC_USER")
    roles = {values[key] for key in role_keys}
    if len(roles) != len(role_keys):
        raise ValueError("PostgreSQL bootstrap, web, migration, cleanup, and VK roles must be distinct")

    password_keys = ("POSTGRES_PASSWORD", "POSTGRES_APP_PASSWORD", "POSTGRES_MIGRATION_PASSWORD", "POSTGRES_CLEANUP_PASSWORD", "POSTGRES_VK_SYNC_PASSWORD")
    for key in password_keys:
        if not re.fullmatch(r"[0-9a-f]{64}", values[key]):
            raise ValueError(f"{key} must be a 64-character hexadecimal secret")
    if len({values[key] for key in password_keys}) != len(password_keys):
        raise ValueError("PostgreSQL role passwords must be unique")

    if not _is_false(values.get("DJANGO_DEBUG", "false")):
        raise ValueError("Production requires DJANGO_DEBUG=false")
    if not _is_true(values.get("CSP_REPORT_ONLY_ENABLED", "false")):
        raise ValueError("Production requires CSP_REPORT_ONLY_ENABLED=true")
    for key in ("SECURE_SSL_REDIRECT", "SESSION_COOKIE_SECURE", "CSRF_COOKIE_SECURE"):
        if not _is_true(values.get(key, "false")):
            raise ValueError(f"Production requires {key}=true")

    hosts = [host.strip() for host in values["DJANGO_ALLOWED_HOSTS"].split(",")]
    if not hosts or any(
        not host
        or host.lower() in {"localhost", "127.0.0.1", "*"}
        or not HOSTNAME.fullmatch(host.lstrip("."))
        for host in hosts
    ):
        raise ValueError("DJANGO_ALLOWED_HOSTS must contain real DNS hostnames only")

    origins = [origin.strip() for origin in values["DJANGO_CSRF_TRUSTED_ORIGINS"].split(",") if origin.strip()]
    if not origins:
        raise ValueError("DJANGO_CSRF_TRUSTED_ORIGINS must contain at least one HTTPS origin")
    for origin in origins:
        try:
            parsed = urlsplit(origin)
            hostname = parsed.hostname or ""
            port = parsed.port
            if port is not None and not 1 <= port <= 65535:
                raise ValueError("DJANGO_CSRF_TRUSTED_ORIGINS contains an invalid port")
        except ValueError as error:
            raise ValueError("DJANGO_CSRF_TRUSTED_ORIGINS contains an invalid origin") from error
        if (
            parsed.scheme != "https"
            or not hostname
            or not HOSTNAME.fullmatch(hostname)
            or parsed.username is not None
            or parsed.password is not None
            or parsed.path not in {"", "/"}
            or parsed.query
            or parsed.fragment
        ):
            raise ValueError("DJANGO_CSRF_TRUSTED_ORIGINS must contain exact HTTPS origins without paths or wildcards")

    admin = values["ADMIN_URL"].strip("/")
    if not admin or admin == "admin" or not re.fullmatch(r"[A-Za-z0-9_-]+", admin):
        raise ValueError("Set a non-default URL-safe ADMIN_URL")

    required_values = {
        "HTTP_BIND": "0.0.0.0",
        "HTTP_PORT": "80",
        "HTTPS_BIND": "0.0.0.0",
        "HTTPS_PORT": "443",
    }
    for key, expected in required_values.items():
        if values.get(key) != expected:
            raise ValueError(f"Production requires {key}={expected}")

    if values.get("COMPOSE_FILE") != "compose.yaml:compose.tls.yaml":
        raise ValueError("Production requires exactly COMPOSE_FILE=compose.yaml:compose.tls.yaml")

    certificate = Path(values["TLS_CERTIFICATE_FILE"])
    private_key = Path(values["TLS_PRIVATE_KEY_FILE"])
    if certificate.resolve() == private_key.resolve():
        raise ValueError("TLS certificate and private key must be separate files")
    if not certificate.is_file():
        raise ValueError("TLS_CERTIFICATE_FILE must point to an existing certificate file")
    if not private_key.is_file():
        raise ValueError("TLS_PRIVATE_KEY_FILE must point to an existing private key file")


if __name__ == "__main__":
    try:
        validate(parse(Path(sys.argv[1] if len(sys.argv) > 1 else ".env")))
    except (OSError, ValueError) as error:
        print(f"Production environment invalid: {error}", file=sys.stderr)
        raise SystemExit(1)
    print("Production environment is valid; secret values were not displayed.")
