#!/usr/bin/env python3
"""Compute SRI digests from the exact pinned browser assets served over HTTPS."""
import base64
import hashlib
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

ASSETS = (
    "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3/css/all.min.css",
    "https://cdnjs.cloudflare.com/ajax/libs/animate.css/4.1.1/animate.min.css",
    "https://cdn.jsdelivr.net/npm/tailwindcss@2.2.19/dist/tailwind.min.css",
    "https://cdn.jsdelivr.net/npm/alpinejs@3.17.6/dist/cdn.min.js",
    "https://cdnjs.cloudflare.com/ajax/libs/wow/1.1.2/wow.min.js",
    "https://cdnjs.cloudflare.com/ajax/libs/jquery/3.6.0/jquery.min.js",
)


def main():
    for url in ASSETS:
        request = Request(url, headers={"User-Agent": "gazprom-kafedra-sri-audit/1.0"})
        with urlopen(request, timeout=30) as response:
            final_url = urlsplit(response.geturl())
            original_url = urlsplit(url)
            content_type = response.headers.get("Content-Type", "").lower()
            content = response.read()
        if final_url.scheme != "https" or final_url.hostname != original_url.hostname:
            raise RuntimeError(f"Unexpected redirect while retrieving pinned asset: {url}")
        if "text/html" in content_type or not content:
            raise RuntimeError(f"Unexpected response for pinned browser asset: {url}")
        digest = base64.b64encode(hashlib.sha384(content).digest()).decode("ascii")
        print(
            f'{url}\n'
            f'  integrity="sha384-{digest}" crossorigin="anonymous" '
            'referrerpolicy="no-referrer"'
        )


if __name__ == "__main__":
    main()
