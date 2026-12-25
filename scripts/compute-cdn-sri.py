"""Verify the exact pinned CDN bytes and their SRI attributes in templates."""
import base64
import hashlib
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

EXPECTED_SRI = {
    "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3/css/all.min.css":
        "sha384-5e2ESR8Ycmos6g3gAKr1Jvwye8sW4U1u/cAKulfVJnkakCcMqhOudbtPnvJ+nbv7",
    "https://cdnjs.cloudflare.com/ajax/libs/animate.css/4.1.1/animate.min.css":
        "sha384-Gu3KVV2H9d+yA4QDpVB7VcOyhJlAVrcXd0thEjr4KznfaFPLe0xQJyonVxONa4ZC",
    "https://cdn.jsdelivr.net/npm/tailwindcss@2.2.19/dist/tailwind.min.css":
        "sha384-HtMZLkYo+pR5/u7zCzXxMJP6QoNnQJt1qkHM0EaOPvGDIzaVZbmYr/TlvUZ/sKAg",
    "https://cdn.jsdelivr.net/npm/alpinejs@3.17.6/dist/cdn.min.js":
        "sha384-xIMl+lkjsDN8G/RIDBscY4bn6EwDgUiYfxXAt02gtaARqjJCvekwd9j1fMnY6n5x",
    "https://cdnjs.cloudflare.com/ajax/libs/wow/1.1.2/wow.min.js":
        "sha384-V27yAyb3yYhZbiwaK9Sgxh9Cywkf/H2al4wcrcp/hKF9ZYT7d5saGJFoO/0v1Cgs",
    "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css":
        "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=",
    "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js":
        "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=",
}


class IntegrityParser(HTMLParser):
    def __init__(self, path):
        super().__init__(convert_charrefs=True)
        self.path = path
        self.found = set()
        self.errors = []

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        url = values.get("href") or values.get("src")
        if url not in EXPECTED_SRI:
            return

        self.found.add(url)
        if values.get("integrity") != EXPECTED_SRI[url]:
            self.errors.append(f"{self.path}: incorrect or missing SRI for {url}")
        if values.get("crossorigin") != "anonymous":
            self.errors.append(f"{self.path}: crossorigin=anonymous missing for {url}")
        if values.get("referrerpolicy") != "no-referrer":
            self.errors.append(f"{self.path}: referrerpolicy=no-referrer missing for {url}")


def main():
    errors = []
    found = set()
    for path in sorted(Path("templates").rglob("*.html")):
        parser = IntegrityParser(path)
        parser.feed(path.read_text(encoding="utf-8"))
        errors.extend(parser.errors)
        found.update(parser.found)

    for url, expected in EXPECTED_SRI.items():
        if url not in found:
            errors.append(f"Template reference missing for pinned asset: {url}")

        request = Request(url, headers={"User-Agent": "gazprom-kafedra-sri-audit/1.0"})
        with urlopen(request, timeout=30) as response:
            final_url = urlsplit(response.geturl())
            original_url = urlsplit(url)
            content_type = response.headers.get("Content-Type", "").lower()
            content = response.read()

        if final_url.scheme != "https" or final_url.hostname != original_url.hostname:
            errors.append(f"Unexpected redirect while retrieving pinned asset: {url}")
            continue
        if "text/html" in content_type or not content:
            errors.append(f"Unexpected response for pinned browser asset: {url}")
            continue

        algorithm = expected.split("-", 1)[0]
        if algorithm not in {"sha256", "sha384", "sha512"}:
            errors.append(f"Unsupported SRI algorithm for {url}: {algorithm}")
            continue
        actual = algorithm + "-" + base64.b64encode(
            hashlib.new(algorithm, content).digest()
        ).decode("ascii")
        if actual != expected:
            errors.append(f"CDN bytes no longer match the pinned SRI value: {url}")
        else:
            print(f"Verified SRI: {url}")

    if errors:
        for error in errors:
            print(f"ERROR: {error}")
        return 1
    print(f"Verified {len(EXPECTED_SRI)} pinned browser assets.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
