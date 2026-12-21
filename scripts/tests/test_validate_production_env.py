import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "validate-production-env.py"


class ValidateProductionEnvTests(unittest.TestCase):
    def make_env(self, directory):
        root = Path(directory)
        cert = root / "fullchain.pem"
        key = root / "privkey.pem"
        cert.write_text("test certificate", encoding="utf-8")
        key.write_text("test private key", encoding="utf-8")
        values = {
            "DJANGO_SECRET_KEY": "s" * 64,
            "POSTGRES_PASSWORD": "a" * 64,
            "POSTGRES_APP_PASSWORD": "b" * 64,
            "POSTGRES_MIGRATION_PASSWORD": "c" * 64,
            "POSTGRES_DB": "gazprom_kafedra",
            "POSTGRES_USER": "gazprom_kafedra",
            "POSTGRES_APP_USER": "gazprom_kafedra_app",
            "POSTGRES_MIGRATION_USER": "gazprom_kafedra_migrator",
            "DJANGO_ALLOWED_HOSTS": "example.com,www.example.com",
            "DJANGO_CSRF_TRUSTED_ORIGINS": "https://example.com,https://www.example.com",
            "DJANGO_DEBUG": "false",
            "SECURE_SSL_REDIRECT": "true",
            "SESSION_COOKIE_SECURE": "true",
            "CSRF_COOKIE_SECURE": "true",
            "CSP_REPORT_ONLY_ENABLED": "true",
            "ADMIN_URL": "manage-random/",
            "HTTP_BIND": "0.0.0.0",
            "HTTP_PORT": "80",
            "HTTPS_BIND": "0.0.0.0",
            "HTTPS_PORT": "443",
            "COMPOSE_FILE": "compose.yaml:compose.tls.yaml",
            "TLS_CERTIFICATE_FILE": str(cert),
            "TLS_PRIVATE_KEY_FILE": str(key),
        }
        env = root / ".env"
        env.write_text("".join(f"{key}={value}\n" for key, value in values.items()), encoding="utf-8")
        return env

    def test_accepts_public_http_and_https_bindings(self):
        with tempfile.TemporaryDirectory() as directory:
            env = self.make_env(directory)
            result = subprocess.run([sys.executable, str(SCRIPT), str(env)], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)

    def test_rejects_loopback_https_binding(self):
        with tempfile.TemporaryDirectory() as directory:
            env = self.make_env(directory)
            content = env.read_text(encoding="utf-8").replace("HTTPS_BIND=0.0.0.0", "HTTPS_BIND=127.0.0.1")
            env.write_text(content, encoding="utf-8")
            result = subprocess.run([sys.executable, str(SCRIPT), str(env)], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("HTTPS_BIND=0.0.0.0", result.stderr)

    def test_rejects_non_public_http_port(self):
        with tempfile.TemporaryDirectory() as directory:
            env = self.make_env(directory)
            content = env.read_text(encoding="utf-8").replace("HTTP_PORT=80", "HTTP_PORT=8080")
            env.write_text(content, encoding="utf-8")
            result = subprocess.run([sys.executable, str(SCRIPT), str(env)], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("HTTP_PORT=80", result.stderr)


if __name__ == "__main__":
    unittest.main()
