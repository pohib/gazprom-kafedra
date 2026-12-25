import unittest
from pathlib import Path

import yaml


ROOT = Path(__file__).resolve().parents[2]


class ComposeSecurityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.compose = yaml.safe_load((ROOT / "compose.yaml").read_text(encoding="utf-8"))

    def test_network_address_pools_are_configurable_per_compose_environment(self):
        networks = self.compose["networks"]
        self.assertEqual(
            networks["frontend"]["ipam"]["config"][0]["subnet"],
            "${FRONTEND_SUBNET:-172.30.0.0/24}",
        )
        self.assertEqual(
            networks["backend"]["ipam"]["config"][0]["subnet"],
            "${BACKEND_SUBNET:-172.31.0.0/24}",
        )
        nginx_frontend = self.compose["services"]["nginx"]["networks"]["frontend"]
        self.assertEqual(nginx_frontend["ipv4_address"], "${NGINX_FRONTEND_IP:-172.30.0.10}")

    def test_admin_login_is_rate_limited_by_the_real_client_ip(self):
        nginx = (ROOT / "nginx/default.conf").read_text(encoding="utf-8")
        self.assertIn(
            "limit_req_zone $binary_remote_addr zone=admin_login:10m rate=10r/m;",
            nginx,
        )
        self.assertIn("location ~ ^/[^/]+/login/?$", nginx)
        self.assertIn("limit_req zone=admin_login burst=5 nodelay;", nginx)
        self.assertIn("proxy_set_header X-Forwarded-For $remote_addr;", nginx)
        login_block = nginx.split("location ~ ^/[^/]+/login/?$ {", 1)[1].split("location / {", 1)[0]
        self.assertIn("proxy_hide_header Referrer-Policy;", login_block)
        self.assertIn("add_header Referrer-Policy strict-origin-when-cross-origin always;", login_block)
        self.assertIn("add_header X-Frame-Options DENY always;", login_block)
        self.assertTrue((ROOT / "scripts/tests/verify-nginx-rate-limit.sh").is_file())

    def test_database_is_not_attached_to_the_proxy_network(self):
        services = self.compose["services"]
        self.assertEqual(set(services["db"]["networks"]), {"backend"})
        self.assertEqual(set(services["nginx"]["networks"]), {"frontend", "ingress"})
        self.assertIn("CHOWN", services["db"]["cap_add"])
        self.assertIn("SETUID", services["db"]["cap_add"])
        self.assertIn("backend", services["web"]["networks"])
        self.assertIn("frontend", services["web"]["networks"])

    def test_dedicated_egress_network_is_only_attached_to_web(self):
        services = self.compose["services"]
        networks = self.compose["networks"]
        self.assertTrue(networks["frontend"]["internal"])
        self.assertEqual(networks["ingress"]["driver_opts"]["com.docker.network.bridge.enable_ip_masquerade"], "false")
        self.assertNotIn("ingress", services["web"]["networks"])
        self.assertTrue(networks["backend"]["internal"])
        self.assertEqual(set(services["web"]["networks"]), {"frontend", "backend"})
        self.assertEqual(set(services["vk-sync"]["networks"]), {"backend", "egress"})
        self.assertEqual(services["vk-sync"]["networks"]["egress"]["gw_priority"], 1)
        for name in ("db", "nginx", "privacy-cleanup", "web"):
            self.assertNotIn("egress", self.compose["services"][name]["networks"])

    def test_static_and_media_responses_have_hsts(self):
        nginx = (ROOT / "nginx/default.conf").read_text(encoding="utf-8")
        static_block = nginx.split("location /static/ {", 1)[1].split("location /media/ {", 1)[0]
        media_block = nginx.split("location /media/ {", 1)[1].split("location / {", 1)[0]
        header = 'add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;'
        self.assertEqual(static_block.count(header), 1)
        self.assertEqual(media_block.count(header), 1)


    def test_browser_security_headers_cover_dynamic_static_and_media_responses(self):
        nginx = (ROOT / "nginx/default.conf").read_text(encoding="utf-8")
        expected = (
            'add_header Cross-Origin-Opener-Policy "same-origin" always;',
            'add_header Permissions-Policy "camera=(), microphone=(), payment=(), usb=(), browsing-topics=()" always;',
            "add_header X-Permitted-Cross-Domain-Policies none always;",
        )
        static_block = nginx.split("location /static/ {", 1)[1].split("location /media/ {", 1)[0]
        media_block = nginx.split("location /media/ {", 1)[1].split("location ~ ^/[^/]+/login", 1)[0]
        server_block = nginx.rsplit("    add_header X-Content-Type-Options nosniff always;", 1)[1]
        for header in expected:
            with self.subTest(header=header):
                self.assertIn(header, static_block)
                self.assertIn(header, media_block)
                self.assertIn(header, server_block)

    def test_tls_compose_uses_https_healthcheck(self):
        tls_compose = (ROOT / "compose.tls.yaml").read_text(encoding="utf-8")
        self.assertIn("https://127.0.0.1:8443/static/css/styles.css", tls_compose)

    def test_nginx_does_not_trust_client_supplied_forwarded_for(self):
        nginx = (ROOT / "nginx/default.conf").read_text(encoding="utf-8")
        self.assertNotIn("set_real_ip_from", nginx)
        self.assertNotIn("real_ip_header", nginx)
        self.assertIn("proxy_set_header X-Forwarded-For $remote_addr;", nginx)

    def test_application_uses_runtime_role_and_migrations_use_separate_role(self):
        services = self.compose["services"]
        web_env = services["web"]["environment"]
        migration_env = services["migrate"]["environment"]
        sync_env = services["vk-sync"]["environment"]
        self.assertIn("POSTGRES_APP_USER", web_env["DATABASE_URL"])
        self.assertNotIn("POSTGRES_PASSWORD", web_env)
        self.assertNotIn("VK_ACCESS_TOKEN", web_env)
        self.assertIn("VK_ACCESS_TOKEN", sync_env)
        self.assertIn("POSTGRES_CLEANUP_USER", services["privacy-cleanup"]["environment"]["DATABASE_URL"])
        self.assertIn("POSTGRES_VK_SYNC_USER", sync_env["DATABASE_URL"])
        self.assertNotIn("egress", services["web"]["networks"])
        self.assertIn("POSTGRES_MIGRATION_USER", migration_env["DATABASE_URL"])
        self.assertEqual(services["migrate"]["profiles"], ["migration"])
        self.assertEqual(services["collectstatic"]["network_mode"], "none")
        self.assertIn("static_data:/app/staticfiles", services["collectstatic"]["volumes"])
        self.assertIn("static_data:/app/staticfiles:ro", services["web"]["volumes"])

    def test_deploy_generates_secrets_and_runs_migrations_before_startup(self):
        script = (ROOT / "scripts/deploy-vps.sh").read_text(encoding="utf-8")
        self.assertIn("generate-secrets.py --mode production", script)
        self.assertIn("docker compose --profile migration run --rm --no-deps migrate", script)
        self.assertIn("scripts/check-runtime-db-role.py", script)
        self.assertIn("https://127.0.0.1", script)
        self.assertIn('exec "$ROOT/scripts/deploy-vps.sh" "$@"', script)

    def test_ci_exercises_existing_database_role_upgrade(self):
        script = (ROOT / "scripts/tests/verify-postgres-role-upgrade.sh").read_text(encoding="utf-8")
        self.assertIn("ALTER TABLE public._role_upgrade_probe", script)
        self.assertIn("POSTGRES_MIGRATION_USER", script)

    def test_database_role_upgrade_only_transfers_application_schema_objects(self):
        script = (ROOT / "docker/postgres/10-provision-roles.sh").read_text(encoding="utf-8")
        self.assertIn("FROM pg_tables", script)
        self.assertIn("schemaname = 'public'", script)
        self.assertIn("FROM pg_class AS c", script)
        self.assertNotIn("REASSIGN OWNED", script)
        self.assertIn("NOBYPASSRLS", script)
        self.assertIn("GRANT SELECT (created_at, ip_address), UPDATE (ip_address, user_agent, session_key)", script)
        self.assertIn("GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.news_news, public.news_newsimage", script)
        self.assertIn("GRANT SELECT (cache_key) ON TABLE public.django_cache", script)
        self.assertIn("GRANT DELETE ON TABLE public.django_cache", script)

    def test_gunicorn_control_socket_is_disabled_for_read_only_runtime(self):
        dockerfile = (ROOT / "Dockerfile").read_text(encoding="utf-8")
        self.assertIn("--no-control-socket", dockerfile)

    def test_runtime_image_excludes_host_tools_and_test_suites(self):
        dockerignore = (ROOT / ".dockerignore").read_text(encoding="utf-8")
        self.assertIn("scripts/*", dockerignore)
        self.assertIn("!scripts/check-runtime-db-role.py", dockerignore)
        self.assertIn("docker/postgres/", dockerignore)
        self.assertIn("**/tests.py", dockerignore)

    def test_runtime_database_preflight_checks_privilege_boundaries(self):
        script = (ROOT / "scripts/check-runtime-db-role.py").read_text(encoding="utf-8")
        self.assertIn("rolsuper", script)
        self.assertIn("rolbypassrls", script)
        self.assertIn("has_database_privilege", script)
        self.assertIn("CREATE TABLE public.", script)

    def test_application_cannot_read_database_backups(self):
        for name in ("web", "privacy-cleanup", "vk-sync"):
            mounts = self.compose["services"][name].get("volumes", [])
            self.assertFalse(any("/backups" in str(mount) for mount in mounts))

    def test_runtime_services_use_read_only_root_filesystems(self):
        for name in ("db", "web", "privacy-cleanup", "nginx", "vk-sync", "migrate", "collectstatic"):
            with self.subTest(service=name):
                self.assertIs(self.compose["services"][name].get("read_only"), True)
                self.assertIn("no-new-privileges:true", self.compose["services"][name]["security_opt"])
                self.assertIn("ALL", self.compose["services"][name]["cap_drop"])

    def test_writable_application_paths_are_explicit_volumes(self):
        mounts = self.compose["services"]["web"]["volumes"]
        self.assertIn("media_data:/app/media", mounts)
        self.assertIn("./geoip:/app/geoip:ro", mounts)
        self.assertTrue(self.compose["services"]["web"].get("tmpfs"))
        self.assertIn("static_data:/app/staticfiles:ro", mounts)


if __name__ == "__main__":
    unittest.main()
