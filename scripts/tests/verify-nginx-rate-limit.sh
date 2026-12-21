#!/usr/bin/env bash
set -Eeuo pipefail

status_codes="$(
    for _ in $(seq 1 20); do
        curl --silent --show-error --output /dev/null --write-out '%{http_code}\n' \
            http://127.0.0.1:8080/admin/login/
    done
)"
printf '%s\n' "$status_codes"
grep -q '^429$' <<<"$status_codes"
