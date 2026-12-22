import importlib.util
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "validate-production-env.py"
SPEC = importlib.util.spec_from_file_location("validate_production_env", SCRIPT)
VALIDATOR = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(VALIDATOR)


class ProductionEnvironmentValidationTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        root = Path(self.tempdir.name)
        certificate = root / "fullchain.pem"
        private_key = root / "privkey.pem"
        certificate.write_text("test certificate", encoding="utf-8")
        private_key.write_text("test private key", encoding="utf-8")
        self.values = {
            "DJANGO_SECRET_KEY": "s" * 64,
            "DJANGO_DEBUG": "false",
            "CSP_REPORT_ONLY_ENABLED": "true",
            "DJANGO_ALLOWED_HOSTS": "example.test",
            "DJANGO_CSRF_TRUSTED_ORIGINS": "https://example.test",
            "SECURE_SSL_REDIRECT": "true",
            "SESSION_COOKIE_SECURE": "true",
            "CSRF_COOKIE_SECURE": "true",
            "POSTGRES_DB": "gazprom_kafedra",
            "POSTGRES_USER": "gazprom_kafedra",
            "POSTGRES_PASSWORD": "a" * 64,
            "POSTGRES_APP_USER": "gazprom_kafedra_app",
            "POSTGRES_APP_PASSWORD": "b" * 64,
            "POSTGRES_MIGRATION_USER": "gazprom_kafedra_migrator",
            "POSTGRES_MIGRATION_PASSWORD": "c" * 64,
            "POSTGRES_CLEANUP_USER": "gazprom_kafedra_cleanup",
            "POSTGRES_CLEANUP_PASSWORD": "d" * 64,
            "POSTGRES_VK_SYNC_USER": "gazprom_kafedra_vk_sync",
            "POSTGRES_VK_SYNC_PASSWORD": "e" * 64,
            "ADMIN_URL": "manage-secret-admin",
            "HTTP_BIND": "0.0.0.0",
            "HTTP_PORT": "80",
            "HTTPS_BIND": "0.0.0.0",
            "HTTPS_PORT": "443",
            "COMPOSE_FILE": "compose.yaml:compose.tls.yaml",
            "TLS_CERTIFICATE_FILE": str(certificate),
            "TLS_PRIVATE_KEY_FILE": str(private_key),
        }

    def test_accepts_a_complete_hardened_production_environment(self):
        VALIDATOR.validate(self.values)

    def test_rejects_non_https_csrf_origins(self):
        self.values["DJANGO_CSRF_TRUSTED_ORIGINS"] = "http://example.test"
        with self.assertRaisesRegex(ValueError, "exact HTTPS origins"):
            VALIDATOR.validate(self.values)

    def test_rejects_wildcard_csrf_origins(self):
        self.values["DJANGO_CSRF_TRUSTED_ORIGINS"] = "https://*.example.test"
        with self.assertRaisesRegex(ValueError, "exact HTTPS origins"):
            VALIDATOR.validate(self.values)

    def test_rejects_csrf_origins_with_paths(self):
        self.values["DJANGO_CSRF_TRUSTED_ORIGINS"] = "https://example.test/admin"
        with self.assertRaisesRegex(ValueError, "exact HTTPS origins"):
            VALIDATOR.validate(self.values)

    def test_rejects_reused_database_role_passwords(self):
        self.values["POSTGRES_APP_PASSWORD"] = self.values["POSTGRES_PASSWORD"]
        with self.assertRaisesRegex(ValueError, "must be unique"):
            VALIDATOR.validate(self.values)

    def test_rejects_duplicate_or_unsafe_database_role_names(self):
        self.values["POSTGRES_APP_USER"] = self.values["POSTGRES_USER"]
        with self.assertRaisesRegex(ValueError, "must be distinct"):
            VALIDATOR.validate(self.values)
        self.values["POSTGRES_APP_USER"] = "app;DROP_TABLE"
        with self.assertRaisesRegex(ValueError, "identifier"):
            VALIDATOR.validate(self.values)

    def test_rejects_insecure_csp_report_only_configuration(self):
        self.values["CSP_REPORT_ONLY_ENABLED"] = "false"
        with self.assertRaisesRegex(ValueError, "CSP_REPORT_ONLY_ENABLED=true"):
            VALIDATOR.validate(self.values)

    def test_rejects_non_production_ingress_binding(self):
        self.values["HTTP_BIND"] = "127.0.0.1"
        with self.assertRaisesRegex(ValueError, "HTTP_BIND=0.0.0.0"):
            VALIDATOR.validate(self.values)


if __name__ == "__main__":
    unittest.main()
