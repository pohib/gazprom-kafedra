#!/usr/bin/env python3
"""Validate a production .env file without printing its values."""
import re
import sys
from pathlib import Path

ASSIGNMENT = re.compile(r"^\\s*(?:export\\s+)?([A-Z][A-Z0-9_]*)\\s*=\\s*(.*?)\\s*$")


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
    required = ("DJANGO_SECRET_KEY", "POSTGRES_PASSWORD", "DJANGO_ALLOWED_HOSTS",
                "DJANGO_CSRF_TRUSTED_ORIGINS", "POSTGRES_DB", "POSTGRES_USER")
    for key in required:
        value = values.get(key, "")
        if not value or value.startswith("replace-with-"):
            raise ValueError(f"Set {key} in .env")
    if len(values["DJANGO_SECRET_KEY"]) < 50:
        raise ValueError("DJANGO_SECRET_KEY must contain at least 50 characters")
    if not re.fullmatch(r"[0-9a-f]{64}", values["POSTGRES_PASSWORD"]):
        raise ValueError("POSTGRES_PASSWORD must be a 64-character hexadecimal secret")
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
    if values.get("HTTP_BIND", "127.0.0.1") not in {"127.0.0.1", "0.0.0.0"}:
        raise ValueError("HTTP_BIND must be 127.0.0.1 or 0.0.0.0")
    compose_files = values.get("COMPOSE_FILE", "compose.yaml").split(":")
    if "compose.tls.yaml" not in compose_files:
        raise ValueError("Production requires COMPOSE_FILE=compose.yaml:compose.tls.yaml")
    for key in ("TLS_CERTIFICATE_FILE", "TLS_PRIVATE_KEY_FILE"):
        value = values.get(key, "")
        if not value or not Path(value).is_file():
            raise ValueError(f"{key} must point to an existing certificate/key file")
    if values.get("HTTPS_PORT", "443") != "443":
        raise ValueError("Production HTTPS_PORT must be 443")


if __name__ == "__main__":
    try:
        validate(parse(Path(sys.argv[1] if len(sys.argv) > 1 else ".env")))
    except (OSError, ValueError) as error:
        print(f"Production environment invalid: {error}", file=sys.stderr)
        raise SystemExit(1)
    print("Production environment is valid; secret values were not displayed.")
