#!/usr/bin/env python3
"""Guard the reviewed third-party browser asset origins."""
from collections import defaultdict
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

ALLOWED_HOSTS = {"cdnjs.cloudflare.com", "cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com", "yandex.ru", "taplink.io"}

class AssetParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.assets = []
        self.inline_scripts = 0

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        attr = "src" if tag in {"script", "iframe", "img"} else "href" if tag == "link" and "stylesheet" in (values.get("rel") or "").lower() else None
        if tag == "script" and not values.get("src"):
            self.inline_scripts += 1
        url = values.get(attr) if attr else None
        if url and url.startswith(("http://", "https://")):
            self.assets.append((tag, url, "integrity" in values))

def main():
    hosts = defaultdict(set)
    missing_sri = []
    errors = []
    inline_total = 0
    for path in sorted(Path("templates").rglob("*.html")):
        parser = AssetParser()
        parser.feed(path.read_text(encoding="utf-8"))
        inline_total += parser.inline_scripts
        for tag, url, has_integrity in parser.assets:
            parsed = urlsplit(url)
            host = (parsed.hostname or "").lower()
            hosts[host].add(f"{path}:{tag}")
            if parsed.scheme != "https":
                errors.append(f"{path}: non-HTTPS asset: {url}")
            if host not in ALLOWED_HOSTS:
                errors.append(f"{path}: unreviewed host: {host}")
            if tag in {"script", "link"} and not has_integrity:
                missing_sri.append(f"{path}: {url}")
    print("Reviewed browser asset origins:")
    for host in sorted(hosts):
        print(f"  {host}: {len(hosts[host])} reference(s)")
    print(f"Inline script blocks: {inline_total}")
    print(f"External scripts/stylesheets without SRI: {len(missing_sri)}")
    for item in missing_sri:
        print(f"  SRI TODO: {item}")
    if errors:
        print("Third-party asset audit failed:")
        for error in errors:
            print(f"  ERROR: {error}")
        return 1
    print("Third-party origins are HTTPS and match the reviewed allowlist.")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
