#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DIR="${1:-$ROOT/backups}"

if [[ ! -d "$BACKUP_DIR" ]]; then
    exit 0
fi

find "$BACKUP_DIR" -type f -name '*.dump' -mmin +10080 -print -delete
