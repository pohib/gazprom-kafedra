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

    def test_creates_distinct_secrets_and_dev_defaults_idempotently(self):
        with tempfile.TemporaryDirectory() as directory:
            env_path = Path(directory) / ".env.dev"
            self.run_generator(env_path)
            first = env_path.read_text(encoding="utf-8")
            self.assertIn("DJANGO_DEBUG=true", first)
            django_key = next(line.split("=", 1)[1] for line in first.splitlines() if line.startswith("DJANGO_SECRET_KEY="))
            postgres_password = next(line.split("=", 1)[1] for line in first.splitlines() if line.startswith("POSTGRES_PASSWORD="))
            self.assertGreaterEqual(len(django_key), 50)
            self.assertRegex(postgres_password, r"^[0-9a-f]{64}$")
            self.assertNotEqual(django_key, postgres_password)
            self.run_generator(env_path)
            self.assertEqual(env_path.read_text(encoding="utf-8"), first)
            if os.name == "posix":
                self.assertEqual(env_path.stat().st_mode & 0o777, 0o600)

    def test_preserves_existing_secrets(self):
        with tempfile.TemporaryDirectory() as directory:
            env_path = Path(directory) / ".env"
            self.run_generator(env_path, mode="production")
            content = env_path.read_text(encoding="utf-8")
            admin_path = next(line.split("=", 1)[1] for line in content.splitlines() if line.startswith("ADMIN_URL="))
            self.assertTrue(admin_path.startswith("manage-"))
            content = content.replace(
                next(line for line in content.splitlines() if line.startswith("DJANGO_SECRET_KEY=")),
                "DJANGO_SECRET_KEY=existing-user-secret",
            )
            env_path.write_text(content, encoding="utf-8")
            self.run_generator(env_path, mode="production")
            self.assertIn("DJANGO_SECRET_KEY=existing-user-secret", env_path.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
