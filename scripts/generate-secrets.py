#!/usr/bin/env python3
"""Create a private env file and fill only known placeholder secrets."""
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
}


def generate(mode: str, target: Path) -> None:
    created = not target.exists()
    if created:
        if not TEMPLATE.is_file():
            raise SystemExit(f"Template not found: {TEMPLATE}")
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(TEMPLATE, target)

    original = target.read_text(encoding="utf-8")
    values = {
        "DJANGO_SECRET_KEY": secrets.token_urlsafe(64),
        "POSTGRES_PASSWORD": secrets.token_hex(32),
    }
    output = []
    found = set()
    for line in original.splitlines():
        match = re.match(r"^([A-Z][A-Z0-9_]*)=(.*)$", line)
        if match and match.group(1) in PLACEHOLDERS:
            key, current = match.groups()
            found.add(key)
            if current.strip() in {"", PLACEHOLDERS[key]}:
                line = f"{key}={values[key]}"
        output.append(line)

    missing = set(PLACEHOLDERS) - found
    if missing:
        raise SystemExit("Missing required env keys: " + ", ".join(sorted(missing)))

    if mode == "production":
        admin_path = f"manage-{secrets.token_urlsafe(18).replace('_', '-')}/"
        output = [
            f"ADMIN_URL={admin_path}" if line.strip() in {"ADMIN_URL=admin/", "ADMIN_URL="} else line
            for line in output
        ]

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
            pattern = re.compile(rf"^{re.escape(key)}=.*$", re.MULTILINE)
            output_text = "\n".join(output)
            if pattern.search(output_text):
                output = [
                    pattern.sub(f"{key}={value}", line) if line.startswith(f"{key}=") else line
                    for line in output
                ]

    rendered = "\n".join(output).rstrip() + "\n"
    if rendered != original:
        target.write_text(rendered, encoding="utf-8")
    os.chmod(target, stat.S_IRUSR | stat.S_IWUSR)
    print(f"{'Created' if created else 'Updated'} {target} (permissions 600).")
    print("Secrets are not printed. Review host, HTTPS and VK settings before deployment.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("dev", "production"), default="production")
    parser.add_argument("--env-file", type=Path, default=ROOT / ".env")
    args = parser.parse_args()
    generate(args.mode, args.env_file.resolve())


if __name__ == "__main__":
    main()
