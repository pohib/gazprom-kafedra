#!/usr/bin/env python3
"""Inventory third-party browser requests and report SRI/CSP migration work."""
from collections import Counter, defaultdict
from html.parser import HTMLParser
from pathlib import Path
import re
from urllib.parse import urlsplit

ALLOWED_HOSTS = {
    "cdnjs.cloudflare.com",
    "cdn.jsdelivr.net",
    "fonts.googleapis.com",
    "fonts.gstatic.com",
    "yandex.ru",
    "maps.yastatic.net",
    "mc.yandex.ru",
    "static-mon.yandex.net",
    "core-renderer-tiles.maps.yandex.ru",
    "mc.yandex.com",
}
RESOURCE_ATTRIBUTES = {
    "script": ("src",),
    "iframe": ("src",),
    "img": ("src", "srcset"),
    "source": ("src", "srcset"),
    "video": ("src", "poster"),
    "audio": ("src",),
    "track": ("src",),
    "embed": ("src",),
    "object": ("data",),
}
CSS_URL = re.compile(r"url\(\s*(['\"]?)(https?://[^)'\"\s]+)\1\s*\)", re.IGNORECASE)
JS_URL = re.compile(r"""(?:(?:fetch|import)\s*\(\s*|(?:src|href)\s*[:=]\s*)['"](https?://[^'"]+)['"]""")
URL_IN_SRCSET = re.compile(r"https?://[^\s,]+")


class AssetParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.assets = []
        self.inline_scripts = 0
        self.inline_styles = 0
        self.inline_script_urls = []
        self.inline_css_urls = []
        self.data_script_blocks = 0
        self.inline_event_handlers = Counter()
        self.inline_style_attributes = 0
        self.alpine_directives = Counter()
        self._in_script = False
        self._in_style = False
        self._script_parts = []
        self._style_parts = []

    def _record(self, tag, url, has_integrity, kind):
        if url and url.startswith(("http://", "https://")):
            self.assets.append((tag, url.strip(), has_integrity, kind))

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        for attribute, _ in attrs:
            attribute = (attribute or "").lower()
            if attribute.startswith("on") and len(attribute) > 2:
                self.inline_event_handlers[attribute] += 1
            if attribute == "style":
                self.inline_style_attributes += 1
            if attribute.startswith(("x-", "@", ":")):
                self.alpine_directives[attribute] += 1

        if tag == "script":
            if values.get("src"):
                self._record(tag, values["src"], "integrity" in values, "script")
            elif (values.get("type") or "").lower() in {"application/json", "application/ld+json"}:
                self.data_script_blocks += 1
            else:
                self.inline_scripts += 1
                self._in_script = True
                self._script_parts = []
        elif tag == "style":
            self.inline_styles += 1
            self._in_style = True
            self._style_parts = []

        for attr in RESOURCE_ATTRIBUTES.get(tag, ()):
            value = values.get(attr, "")
            if attr == "srcset":
                for url in URL_IN_SRCSET.findall(value):
                    self._record(tag, url, False, "resource")
            else:
                self._record(tag, value, False, "resource")

        if tag == "link":
            rel = set((values.get("rel") or "").lower().split())
            kind = "stylesheet" if "stylesheet" in rel else "preload" if "preload" in rel or "modulepreload" in rel else "resource"
            self._record(tag, values.get("href"), "integrity" in values, kind)

        style = values.get("style", "")
        self.inline_css_urls.extend(CSS_URL.findall(style))

    def handle_endtag(self, tag):
        if tag == "script" and self._in_script:
            content = "".join(self._script_parts)
            self.inline_script_urls.extend(JS_URL.findall(content))
            self._in_script = False
        elif tag == "style" and self._in_style:
            content = "".join(self._style_parts)
            self.inline_css_urls.extend(CSS_URL.findall(content))
            self._in_style = False

    def handle_data(self, data):
        if self._in_script:
            self._script_parts.append(data)
        if self._in_style:
            self._style_parts.append(data)


def main():
    hosts = defaultdict(set)
    missing_sri = []
    errors = []
    inline_total = 0
    inline_style_total = 0
    data_script_total = 0
    inline_style_attribute_total = 0
    inline_event_handlers = Counter()
    alpine_directives = Counter()
    dynamic_urls = []
    templates = sorted(Path("templates").rglob("*.html"))
    stylesheets = sorted(Path("static").rglob("*.css"))
    javascript_files = sorted(Path("static").rglob("*.js"))

    for path in templates:
        parser = AssetParser()
        parser.feed(path.read_text(encoding="utf-8"))
        inline_total += parser.inline_scripts
        inline_style_total += parser.inline_styles
        data_script_total += parser.data_script_blocks
        inline_style_attribute_total += parser.inline_style_attributes
        inline_event_handlers.update(parser.inline_event_handlers)
        alpine_directives.update(parser.alpine_directives)
        dynamic_urls.extend((path, url) for url in parser.inline_script_urls)
        for url in parser.inline_css_urls:
            # CSS URL extraction returns (quote, URL) pairs.
            if isinstance(url, tuple):
                url = url[1]
            parser.assets.append(("style", url, False, "resource"))
        for tag, url, has_integrity, kind in parser.assets:
            parsed = urlsplit(url)
            host = (parsed.hostname or "").lower()
            hosts[host].add(f"{path}:{tag}:{kind}")
            if parsed.scheme != "https" or not host:
                errors.append(f"{path}: non-HTTPS or malformed browser URL: {url}")
            if host not in ALLOWED_HOSTS:
                errors.append(f"{path}: unreviewed browser origin: {host or '(missing host)'}")
            if kind in {"script", "stylesheet"} and not has_integrity:
                missing_sri.append(f"{path}: {url}")

    for path in stylesheets:
        content = path.read_text(encoding="utf-8")
        for _, url in CSS_URL.findall(content):
            parsed = urlsplit(url)
            host = (parsed.hostname or "").lower()
            hosts[host].add(f"{path}:css:url()")
            if parsed.scheme != "https" or not host:
                errors.append(f"{path}: non-HTTPS or malformed CSS URL: {url}")
            if host not in ALLOWED_HOSTS:
                errors.append(f"{path}: unreviewed CSS origin: {host or '(missing host)'}")

    for path in javascript_files:
        content = path.read_text(encoding="utf-8")
        dynamic_urls.extend((path, url) for url in JS_URL.findall(content))

    print("Third-party browser origins:")
    for host in sorted(hosts):
        print(f"  {host}: {len(hosts[host])} reference(s)")
    print(f"Inline script blocks: {inline_total}")
    print(f"Inline style blocks: {inline_style_total}")
    print(f"JSON data script blocks: {data_script_total}")
    print(f"Inline style attributes: {inline_style_attribute_total}")
    print(f"Inline event handler attributes: {sum(inline_event_handlers.values())}")
    for attribute, count in sorted(inline_event_handlers.items()):
        print(f"  {attribute}: {count}")
    print(f"Alpine directive attributes: {sum(alpine_directives.values())}")
    for attribute, count in sorted(alpine_directives.items()):
        print(f"  {attribute}: {count}")
    print(f"External scripts/stylesheets without SRI: {len(missing_sri)}")
    for item in missing_sri:
        print(f"  SRI TODO: {item}")
    if dynamic_urls:
        print(f"External URLs referenced by inline JavaScript: {len(dynamic_urls)}")
        for path, url in dynamic_urls:
            print(f"  DYNAMIC: {path}: {url}")
    print("Note: template expressions, runtime-generated URLs, and CSS imported by remote stylesheets require browser/network inspection.")
    if errors:
        print("Third-party asset audit failed:")
        for error in errors:
            print(f"  ERROR: {error}")
        return 1
    print("Static browser asset origins are HTTPS and match the reviewed allowlist.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
