# Deployment scripts

- `generate-secrets.py`: generate or repair private environment files.
- `validate-production-env.py`: validate VPS production environment without printing secrets.
- `deploy-vps.sh`: guarded fast-forward deployment, PostgreSQL pre-deploy backup, Compose health checks, smoke tests, and best-effort previous-image rollback.
- `backup-vps.sh`: create a PostgreSQL custom-format backup.
- `restore-vps.sh`: destructive restore with explicit confirmation.

For Render deployment see [deploy/RENDER.md](../deploy/RENDER.md). For VPS details see [deploy/README.md](../deploy/README.md). Local development uses `scripts/dev.ps1` or `scripts/dev.sh` with `.env.dev`.
