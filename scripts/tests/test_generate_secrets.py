import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "generate-secrets.py"


class GenerateSecretsTests(unittest.TestCase):
    def run_generator(self, path, mode="dev"):
        return subprocess.run(
            [sys.executable, str(SCRIPT), "--mode", mode, "--env-file", str(path)],
            check=True,
            capture_output=True,
            text=True,
        )

    @staticmethod
    def values(path):
        result = {}
        for line in path.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if stripped and not stripped.startswith("#") and "=" in stripped:
                key, value = stripped.split("=", 1)
                result[key.strip()] = value.strip().strip('"').strip("'")
        return result

    def test_creates_distinct_secrets_and_dev_defaults_idempotently(self):
        with tempfile.TemporaryDirectory() as directory:
            env_path = Path(directory) / ".env.dev"
            self.run_generator(env_path)
            first = env_path.read_text(encoding="utf-8")
            values = self.values(env_path)
            self.assertEqual(values["DJANGO_DEBUG"], "true")
            self.assertGreaterEqual(len(values["DJANGO_SECRET_KEY"]), 50)
            self.assertRegex(values["POSTGRES_PASSWORD"], r"^[0-9a-f]{64}$")
            self.assertRegex(values["POSTGRES_APP_PASSWORD"], r"^[0-9a-f]{64}$")
            self.assertRegex(values["POSTGRES_MIGRATION_PASSWORD"], r"^[0-9a-f]{64}$")
            self.assertEqual(values["POSTGRES_APP_USER"], "gazprom_kafedra_app")
            self.assertEqual(values["POSTGRES_MIGRATION_USER"], "gazprom_kafedra_migrator")
            self.assertEqual(len({values["POSTGRES_PASSWORD"], values["POSTGRES_APP_PASSWORD"], values["POSTGRES_MIGRATION_PASSWORD"]}), 3)
            self.assertNotEqual(values["DJANGO_SECRET_KEY"], values["POSTGRES_PASSWORD"])
            self.run_generator(env_path)
            self.assertEqual(env_path.read_text(encoding="utf-8"), first)
            if os.name == "posix":
                self.assertEqual(env_path.stat().st_mode & 0o777, 0o600)

    def test_preserves_existing_secrets(self):
        with tempfile.TemporaryDirectory() as directory:
            env_path = Path(directory) / ".env"
            self.run_generator(env_path, mode="production")
            values = self.values(env_path)
            admin_path = values["ADMIN_URL"]
            self.assertTrue(admin_path.startswith("manage-"))
            env_path.write_text(
                env_path.read_text(encoding="utf-8").replace(
                    next(line for line in env_path.read_text(encoding="utf-8").splitlines()
                         if line.startswith("DJANGO_SECRET_KEY=")),
                    "DJANGO_SECRET_KEY=existing-user-secret",
                ),
                encoding="utf-8",
            )
            self.run_generator(env_path, mode="production")
            values = self.values(env_path)
            self.assertEqual(values["DJANGO_SECRET_KEY"], "existing-user-secret")
            self.assertEqual(values["ADMIN_URL"], admin_path)
            self.assertEqual(values["DJANGO_DEBUG"], "false")
            self.assertEqual(values["SECURE_SSL_REDIRECT"], "true")
            self.assertEqual(values["SESSION_COOKIE_SECURE"], "true")
            self.assertEqual(values["CSRF_COOKIE_SECURE"], "true")
            self.assertEqual(values["CSP_REPORT_ONLY_ENABLED"], "true")
            self.assertEqual(values["HTTP_BIND"], "0.0.0.0")
            self.assertEqual(values["HTTP_PORT"], "80")
            self.assertEqual(values["HTTPS_BIND"], "0.0.0.0")
            self.assertEqual(values["HTTPS_PORT"], "443")
            self.assertEqual(values["COMPOSE_FILE"], "compose.yaml:compose.tls.yaml")
            self.assertEqual(values["CSP_REPORT_ONLY_ENABLED"], "true")

    def test_repairs_missing_keys_and_accepts_spaces_around_equals(self):
        with tempfile.TemporaryDirectory() as directory:
            env_path = Path(directory) / ".env"
            env_path.write_text(
                "DJANGO_SECRET_KEY = replace-with-a-unique-random-secret-at-least-50-characters\n"
                "POSTGRES_DB = my_database\n",
                encoding="utf-8",
            )
            self.run_generator(env_path, mode="production")
            values = self.values(env_path)
            self.assertGreaterEqual(len(values["DJANGO_SECRET_KEY"]), 50)
            self.assertRegex(values["POSTGRES_PASSWORD"], r"^[0-9a-f]{64}$")
            self.assertEqual(values["POSTGRES_DB"], "my_database")

    def test_rejects_duplicate_secret_keys(self):
        with tempfile.TemporaryDirectory() as directory:
            env_path = Path(directory) / ".env"
            env_path.write_text(
                "DJANGO_SECRET_KEY=first\nDJANGO_SECRET_KEY=second\nPOSTGRES_PASSWORD=old\n",
                encoding="utf-8",
            )
            result = subprocess.run(
                [sys.executable, str(SCRIPT), "--mode", "production", "--env-file", str(env_path)],
                capture_output=True,
                text=True,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("Duplicate DJANGO_SECRET_KEY", result.stderr)


if __name__ == "__main__":
    unittest.main()
