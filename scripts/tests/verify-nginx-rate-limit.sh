#!/usr/bin/env bash
set -Eeuo pipefail

login_headers="$(curl --silent --show-error --dump-header - --output /dev/null http://127.0.0.1:8080/admin/login/)"
grep --ignore-case --quiet '^Referrer-Policy: strict-origin-when-cross-origin' <<<"$login_headers"

status_codes="$(
    for _ in $(seq 1 20); do
        curl --silent --show-error --output /dev/null --write-out '%{http_code}\n' \
            http://127.0.0.1:8080/admin/login/
    done
)"
printf '%s\n' "$status_codes"
grep -q '^429$' <<<"$status_codes"

for path in / /static/css/styles.css /media/__security_header_probe__; do
    headers="$(curl --silent --show-error --dump-header - --output /dev/null "http://127.0.0.1:8080$path")"
    for expected in \
        'Cross-Origin-Opener-Policy: same-origin' \
        'Permissions-Policy: camera=(), microphone=(), payment=(), usb=(), browsing-topics=()' \
        'X-Permitted-Cross-Domain-Policies: none'; do
        if ! grep --ignore-case --fixed-strings --quiet "$expected" <<<"$headers"; then
            printf 'Missing response header on %s: %s\\n' "$path" "$expected" >&2
            exit 1
        fi
    done
done
