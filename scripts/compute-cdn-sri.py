#!/usr/bin/env python3
"""Compute SRI digests from the exact pinned browser assets served over HTTPS."""
import base64
import hashlib

import requests

ASSETS = (
    "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3/css/all.min.css",
    "https://cdnjs.cloudflare.com/ajax/libs/animate.css/4.1.1/animate.min.css",
    "https://cdn.jsdelivr.net/npm/tailwindcss@2.2.19/dist/tailwind.min.css",
    "https://cdn.jsdelivr.net/npm/alpinejs@3.17.6/dist/cdn.min.js",
    "https://cdnjs.cloudflare.com/ajax/libs/wow/1.1.2/wow.min.js",
)


def main():
    session = requests.Session()
    session.headers.update({"User-Agent": "gazprom-kafedra-sri-audit/1.0"})
    for url in ASSETS:
        response = session.get(url, timeout=30)
        response.raise_for_status()
        content_type = response.headers.get("Content-Type", "").lower()
        if "text/html" in content_type or not response.content:
            raise RuntimeError(f"Unexpected response for pinned browser asset: {url}")
        digest = base64.b64encode(hashlib.sha384(response.content).digest()).decode("ascii")
        print(f'{url}\\n  integrity="sha384-{digest}" crossorigin="anonymous" referrerpolicy="no-referrer"')


if __name__ == "__main__":
    main()
