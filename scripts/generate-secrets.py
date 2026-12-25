#!/usr/bin/env python3
"""Create a private env file and generate missing or placeholder secrets safely."""
import argparse
import os
import re
import secrets
import shutil
import stat
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = ROOT / ".env.example"
PLACEHOLDERS = {
    "DJANGO_SECRET_KEY": "replace-with-a-unique-random-secret-at-least-50-characters",
    "POSTGRES_PASSWORD": "replace-with-a-long-random-hex-password",
    "POSTGRES_APP_PASSWORD": "replace-with-a-long-random-hex-password",
    "POSTGRES_MIGRATION_PASSWORD": "replace-with-a-long-random-hex-password",
    "POSTGRES_CLEANUP_PASSWORD": "replace-with-a-long-random-hex-password",
    "POSTGRES_VK_SYNC_PASSWORD": "replace-with-a-long-random-hex-password",
}
ASSIGNMENT = re.compile(r"^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$")


def _value(raw: str) -> str:
    value = raw.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
        return value[1:-1]
    return value


def _generated_values() -> dict[str, str]:
    return {
        "DJANGO_SECRET_KEY": secrets.token_urlsafe(64),
        "POSTGRES_PASSWORD": secrets.token_hex(32),
        "POSTGRES_APP_PASSWORD": secrets.token_hex(32),
        "POSTGRES_MIGRATION_PASSWORD": secrets.token_hex(32),
        "POSTGRES_CLEANUP_PASSWORD": secrets.token_hex(32),
        "POSTGRES_VK_SYNC_PASSWORD": secrets.token_hex(32),
    }


def generate(mode: str, target: Path) -> None:
    created = not target.exists()
    if created:
        if not TEMPLATE.is_file():
            raise SystemExit(f"Template not found: {TEMPLATE}")
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(TEMPLATE, target)

    original = target.read_text(encoding="utf-8-sig")
    lines = original.splitlines()
    occurrences: dict[str, list[int]] = {}
    parsed: dict[str, str] = {}
    for index, line in enumerate(lines):
        stripped = line.lstrip()
        if not stripped or stripped.startswith("#"):
            continue
        match = ASSIGNMENT.match(line)
        if not match:
            continue
        key, raw_value = match.groups()
        occurrences.setdefault(key, []).append(index)
        parsed[key] = _value(raw_value)

    required = set(PLACEHOLDERS)
    for key in required:
        if len(occurrences.get(key, [])) > 1:
            raise SystemExit(f"Duplicate {key} entries in {target}; keep exactly one.")

    for key, default in {
        "POSTGRES_APP_USER": "gazprom_kafedra_app",
        "POSTGRES_MIGRATION_USER": "gazprom_kafedra_migrator",
        "POSTGRES_CLEANUP_USER": "gazprom_kafedra_cleanup",
        "POSTGRES_VK_SYNC_USER": "gazprom_kafedra_vk_sync",
    }.items():
        if not parsed.get(key):
            if key in occurrences:
                lines[occurrences[key][0]] = f"{key}={default}"
            else:
                lines.append(f"{key}={default}")

    generated = _generated_values()
    replacements: dict[str, str] = {}
    for key in required:
        current = parsed.get(key, "")
        if key not in parsed or not current or current == PLACEHOLDERS[key]:
            replacements[key] = generated[key]

    if mode == "dev":
        # The main checkout keeps the production-like default address plan.
        # The separate dev worktree gets isolated bridge ranges and a distinct HTTP port.
        dev_defaults = {
            "FRONTEND_SUBNET": ("", "10.250.30.0/24"),
            "BACKEND_SUBNET": ("", "10.250.31.0/24"),
            "NGINX_FRONTEND_IP": ("", "10.250.30.10"),
            "HTTP_PORT": ("8080", "8081"),
            "DJANGO_CSRF_TRUSTED_ORIGINS": (
                "http://localhost:8080,http://127.0.0.1:8080",
                "http://localhost:8081,http://127.0.0.1:8081",
            ),
            "TRUSTED_PROXY_IPS": (
                "127.0.0.1,::1,172.30.0.10",
                "127.0.0.1,::1,10.250.30.10",
            ),
        }
        for key, (template_default, dev_value) in dev_defaults.items():
            current = parsed.get(key)
            if current is None or current == template_default:
                if key in occurrences:
                    lines[occurrences[key][0]] = f"{key}={dev_value}"
                else:
                    lines.append(f"{key}={dev_value}")

    if mode == "production":
        for key, value in {
            "DJANGO_DEBUG": "false",
            "SECURE_SSL_REDIRECT": "true",
            "SESSION_COOKIE_SECURE": "true",
            "CSRF_COOKIE_SECURE": "true",
            "CSP_REPORT_ONLY_ENABLED": "true",
        }.items():
            if key not in parsed:
                lines.append(f"{key}={value}")
            elif parsed[key].lower() in {"", "false", "0", "no", "off"}:
                index = occurrences[key][0]
                lines[index] = f"{key}={value}"
                parsed[key] = value

        production_ports = {
            "HTTP_BIND": "0.0.0.0",
            "HTTP_PORT": "80",
            "HTTPS_BIND": "0.0.0.0",
            "HTTPS_PORT": "443",
        }
        for key, value in production_ports.items():
            if key in occurrences:
                lines[occurrences[key][0]] = f"{key}={value}"
            else:
                lines.append(f"{key}={value}")

        compose_value = "compose.yaml:compose.tls.yaml"
        if "COMPOSE_FILE" in occurrences:
            lines[occurrences["COMPOSE_FILE"][0]] = f"COMPOSE_FILE={compose_value}"
        else:
            lines.append(f"COMPOSE_FILE={compose_value}")

        admin_value = parsed.get("ADMIN_URL", "").strip("/")
        if not admin_value or admin_value == "admin":
            admin_path = f"manage-{secrets.token_urlsafe(24).replace('_', '-').replace('/', '-')}/"
            if "ADMIN_URL" in occurrences:
                lines[occurrences["ADMIN_URL"][0]] = f"ADMIN_URL={admin_path}"
            else:
                lines.append(f"ADMIN_URL={admin_path}")

    for key, value in replacements.items():
        if key in occurrences:
            lines[occurrences[key][0]] = f"{key}={value}"
        else:
            lines.append(f"{key}={value}")

    if mode == "dev" and created:
        defaults = {
            "DJANGO_DEBUG": "true",
            "DJANGO_ALLOWED_HOSTS": "localhost,127.0.0.1,web",
            "DJANGO_CSRF_TRUSTED_ORIGINS": "http://localhost:8080,http://127.0.0.1:8080",
            "SECURE_SSL_REDIRECT": "false",
            "SESSION_COOKIE_SECURE": "false",
            "CSRF_COOKIE_SECURE": "false",
        }
        for key, value in defaults.items():
            indexes = occurrences.get(key, [])
            if indexes:
                lines[indexes[0]] = f"{key}={value}"

    rendered = "\n".join(lines).rstrip() + "\n"
    if rendered != original:
        target.write_text(rendered, encoding="utf-8", newline="\n")

    try:
        os.chmod(target, stat.S_IRUSR | stat.S_IWUSR)
    except OSError:
        pass

    final_values = {}
    for line in target.read_text(encoding="utf-8-sig").splitlines():
        match = ASSIGNMENT.match(line)
        if match:
            final_values[match.group(1)] = _value(match.group(2))
    missing = [key for key in required if not final_values.get(key) or final_values[key] == PLACEHOLDERS[key]]
    if missing:
        raise SystemExit("Secret generation failed for: " + ", ".join(sorted(missing)))

    print(f"{'Created' if created else 'Updated'} {target}.")
    if os.name == "posix":
        print("File permissions set to 600. Secrets are not printed.")
    else:
        print("Secrets are not printed. Restrict this file with Windows NTFS ACLs.")
    if mode == "production":
        print("Production defaults enabled. Set real DJANGO_ALLOWED_HOSTS and HTTPS CSRF origins before deployment.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("dev", "production"), default="production")
    parser.add_argument("--env-file", type=Path, default=ROOT / ".env")
    args = parser.parse_args()
    generate(args.mode, args.env_file.resolve())


if __name__ == "__main__":
    main()
