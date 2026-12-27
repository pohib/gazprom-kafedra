"""Verify the exact pinned CDN bytes and their SRI attributes in templates."""
import base64
import hashlib
import time
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

EXPECTED_SRI = {
    "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3/css/all.min.css":
        "sha384-5e2ESR8Ycmos6g3gAKr1Jvwye8sW4U1u/cAKulfVJnkakCcMqhOudbtPnvJ+nbv7",
    "https://cdn.jsdelivr.net/npm/tailwindcss@2.2.19/dist/tailwind.min.css":
        "sha384-HtMZLkYo+pR5/u7zCzXxMJP6QoNnQJt1qkHM0EaOPvGDIzaVZbmYr/TlvUZ/sKAg",
    "https://cdn.jsdelivr.net/npm/alpinejs@3.17.6/dist/cdn.min.js":
        "sha384-xIMl+lkjsDN8G/RIDBscY4bn6EwDgUiYfxXAt02gtaARqjJCvekwd9j1fMnY6n5x",
}


def fetch_pinned_asset(url):
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept": "*/*",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-cache",
    }
    retryable_statuses = {403, 408, 429, 500, 502, 503, 504}
    for attempt in range(4):
        request = Request(url, headers=headers)
        try:
            with urlopen(request, timeout=30) as response:
                return response.geturl(), response.headers, response.read()
        except HTTPError as error:
            if error.code not in retryable_statuses or attempt == 3:
                raise
            print(f"CDN returned HTTP {error.code}; retrying pinned asset fetch ({attempt + 1}/3): {url}")
        except (URLError, TimeoutError):
            if attempt == 3:
                raise
            print(f"CDN request failed; retrying pinned asset fetch ({attempt + 1}/3): {url}")
        time.sleep(2 ** (attempt + 1))
    raise RuntimeError(f"Unable to retrieve pinned CDN asset: {url}")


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

        final_url_value, headers, content = fetch_pinned_asset(url)
        final_url = urlsplit(final_url_value)
        original_url = urlsplit(url)
        content_type = headers.get("Content-Type", "").lower()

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
