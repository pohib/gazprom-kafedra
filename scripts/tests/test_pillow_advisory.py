import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CHECKER = ROOT / "scripts" / "check_pillow_advisory.py"
ADVISORY = "CVE-2026-137940"


class PillowAdvisoryGateTests(unittest.TestCase):
    def run_checker(self, dependencies):
        report = {"dependencies": dependencies}
        with tempfile.TemporaryDirectory() as directory:
            report_path = Path(directory) / "pip-audit.json"
            report_path.write_text(json.dumps(report), encoding="utf-8")
            return subprocess.run(
                [sys.executable, str(CHECKER), str(report_path)],
                cwd=ROOT,
                capture_output=True,
                text=True,
                check=False,
            )

    def test_accepts_only_the_known_unfixed_pillow_advisory(self):
        result = self.run_checker([
            {"name": "pillow", "version": "13.0.0", "vulns": [{"id": ADVISORY}]},
        ])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(ADVISORY, result.stdout)

    def test_rejects_any_additional_dependency_vulnerability(self):
        result = self.run_checker([
            {"name": "pillow", "version": "13.0.0", "vulns": [{"id": ADVISORY}]},
            {"name": "django", "version": "5.2.20", "vulns": [{"id": "CVE-2099-0001"}]},
        ])
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Unexpected dependency findings", result.stderr)

    def test_rejects_a_changed_pillow_version_until_the_exception_is_removed(self):
        result = self.run_checker([
            {"name": "pillow", "version": "13.1.0", "vulns": []},
        ])
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Pillow version changed", result.stderr)


if __name__ == "__main__":
    unittest.main()