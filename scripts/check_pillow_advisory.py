#!/usr/bin/env python3
"""Validate the narrowly scoped, temporary Pillow advisory exception."""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ADVISORY_ID = "CVE-2026-137940"
EXPECTED_PILLOW_VERSION = "13.0.0"
APP_DIRECTORIES = ("core", "news", "halloffame", "myproject")
FORBIDDEN_IMAGEMATH = re.compile(
    r"\b(?:ImageMath|lambda_eval|unsafe_eval|_imagingmath)\b"
)


def validate_report(report):
    dependencies = report.get("dependencies")
    if not isinstance(dependencies, list):
        raise ValueError("pip-audit report has no dependencies array")

    pillow = [
        dependency
        for dependency in dependencies
        if isinstance(dependency, dict)
        and str(dependency.get("name", "")).casefold() == "pillow"
    ]
    if len(pillow) != 1 or pillow[0].get("version") != EXPECTED_PILLOW_VERSION:
        raise ValueError(
            "Pillow version changed; remove this temporary advisory exception "
            "and restore the normal pip-audit gate."
        )

    findings = []
    for dependency in dependencies:
        if not isinstance(dependency, dict):
            raise ValueError("pip-audit report contains an invalid dependency record")
        vulnerabilities = dependency.get("vulns", [])
        if not isinstance(vulnerabilities, list):
            raise ValueError("pip-audit report contains an invalid vulnerability list")
        for vulnerability in vulnerabilities:
            if not isinstance(vulnerability, dict):
                raise ValueError("pip-audit report contains an invalid vulnerability record")
            findings.append((dependency.get("name"), dependency.get("version"), vulnerability.get("id")))

    expected = [("pillow", EXPECTED_PILLOW_VERSION, ADVISORY_ID)]
    normalized = [(str(name).casefold(), version, advisory) for name, version, advisory in findings]
    if normalized != expected:
        raise ValueError(
            f"Unexpected dependency findings: {normalized!r}; "
            f"only {ADVISORY_ID} on Pillow {EXPECTED_PILLOW_VERSION} is temporarily accepted."
        )


def verify_application_does_not_reach_imagemath(root=ROOT):
    violations = []
    for directory in APP_DIRECTORIES:
        for path in (root / directory).rglob("*.py"):
            source = path.read_text(encoding="utf-8")
            if FORBIDDEN_IMAGEMATH.search(source):
                violations.append(str(path.relative_to(root)))
    if violations:
        raise ValueError(
            "Pillow ImageMath references make the temporary exception unsafe: "
            + ", ".join(sorted(violations))
        )

    validators = (root / "core" / "validators.py").read_text(encoding="utf-8")
    if re.search(r"\bTIFF\b|\.tiff?\b", validators, re.IGNORECASE):
        raise ValueError("The upload validator must continue to reject TIFF images.")


def main():
    if len(sys.argv) != 2:
        raise SystemExit("Usage: check_pillow_advisory.py pip-audit.json")

    try:
        report = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
        validate_report(report)
        verify_application_does_not_reach_imagemath()
    except (OSError, json.JSONDecodeError, ValueError) as exc:
        raise SystemExit(f"Pillow advisory exception rejected: {exc}") from exc

    print(
        f"Accepted only {ADVISORY_ID} on Pillow {EXPECTED_PILLOW_VERSION}: "
        "the affected ImageMath API is not referenced by application code, "
        "and TIFF uploads remain rejected. Remove this exception when Pillow "
        "publishes the upstream fix."
    )


if __name__ == "__main__":
    main()
