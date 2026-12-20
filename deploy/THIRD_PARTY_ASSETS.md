# Browser third-party asset inventory

CI runs scripts/audit-third-party-assets.py to inventory statically declared browser requests, check HTTPS and reviewed origins, report missing Subresource Integrity (SRI), and count inline event handlers, inline style attributes, and Alpine directives. Chromium also records runtime third-party origins for the home, plan, partners, enrollment, events, calendar, achievements, contact, and graduates pages in the runtime-origins.json artifact. The audit covers template resource attributes (src, srcset, poster, data), external stylesheets/scripts, inline CSS url(), and external URLs found in a subset of inline JavaScript patterns. It also scans static CSS files.

A clean audit does not prove that runtime-generated requests are complete: Alpine-bound attributes, dynamically constructed URLs, remote CSS imports, and requests initiated inside third-party scripts still need browser/network inspection. Allowlisting an origin is not an approval of every resource it serves.

| Origin | Current use | Assessment / next action |
|---|---|---|
| fonts.googleapis.com / fonts.gstatic.com | Montserrat stylesheet and font files | The stylesheet remains without SRI because its response is dynamically tailored. Consider self-hosting Montserrat to remove a third-party request and reduce visitor metadata exposure. SRI on the stylesheet would not pin the font files it imports. |
| cdnjs.cloudflare.com | Font Awesome 6.0.0-beta3, animate.css 4.1.1, WOW.js 1.1.2, jQuery 3.6.0 | Exact pinned files now have SRI. CI recomputes SHA-384 from the HTTPS response and fails if the bytes no longer match the committed integrity value. |
| cdn.jsdelivr.net | Tailwind CSS 2.2.19, Alpine.js 3.17.6 | Exact pinned files now have SRI and are checked in CI. Tailwind's browser CDN build is legacy and should be replaced with a generated local stylesheet. Alpine's standard build uses dynamic evaluation and complicates a strict CSP; assess the CSP-compatible build against all current expressions before changing it. |
| yandex.ru | Embedded map document on the homepage | Keep the map working; its frame is loaded from this origin. |
| maps.yastatic.net | Map scripts, stylesheets, and fetch requests | Observed by Chromium on the homepage; included in the report-only script/style/connect allowlist. |
| mc.yandex.ru | Map-related script | Observed at runtime on the homepage; included in script-src. |
| static-mon.yandex.net | Map monitoring fetch | Observed at runtime; included in connect-src. |
| core-renderer-tiles.maps.yandex.ru | Map tile fetches | Observed at runtime; included in img-src and connect-src. |
| mc.yandex.com | Map telemetry and image requests | Observed at runtime; included in img-src and connect-src. |

## SRI status

Six immutable external CSS/JS assets now use SHA-384 SRI with crossorigin=anonymous and referrerpolicy=no-referrer. The CI verifier checks both the exact template attributes and the bytes currently returned for each pinned URL. A changed CDN response fails CI rather than silently updating the expected hash.

Google Fonts remains the one static stylesheet without SRI because its response may vary by user agent. Font files loaded by a stylesheet are separate requests and are not protected by the stylesheet's integrity attribute; self-hosting is the preferred next step.

## Browser regression checks

The Docker Compose CI job starts the real Django/Nginx stack, creates temporary database fixtures, and runs Chromium through Playwright. It checks the partner map at desktop and mobile viewport sizes (marker count, zoom, popover visibility, and drag behavior), authenticates to Django Admin and verifies the branding/statistics stylesheet and graduate changelist, then checks news and graduate dialogs at desktop and mobile viewport sizes. Modal checks scroll the actual content, verify close-button anchoring and scrollbar styling, test the news image viewer and Escape behavior, and check focus restoration. Browser screenshots are uploaded as the browser-modal-smoke artifact.

## CSP Report-Only rollout

CSP is not enabled yet. The homepage contains inline scripts, inline event handlers, Alpine expressions, and an embedded Yandex map. The shared base template also initializes WOW.js inline. A policy that omits these cases will produce violations and may break functionality once enforced.

Safe rollout sequence:
1. Complete static and runtime request inventory on the home, partners, news, graduates, calendar, and admin-facing pages.
2. Self-host stable CSS/JS where practical; add independently verified SRI to remaining immutable CDN assets.
3. Move inline scripts and event handlers into static files or introduce per-response nonces. Evaluate Alpine's CSP-compatible build with a regression suite.
4. Add a report collector that validates and size-limits incoming reports, avoids logging full URLs or user-controlled samples, and rate-limits abusive submissions.
5. Enable a deliberately broad Content-Security-Policy-Report-Only header behind an environment flag. Review real reports and browser behavior before tightening directives.
6. Only consider enforcement after violations are understood and the full UI has been tested.

Do not deploy a strict or enforcing policy based only on the current static scan. Third-party fonts, CDNs, map providers, and embedded services can receive visitor network metadata when loaded.


## CSP Report-Only collector

A report-only middleware and collector are available behind the CSP_REPORT_ONLY_ENABLED environment flag, which defaults to false. When enabled, responses receive a Content-Security-Policy-Report-Only policy and a Reporting-Endpoints declaration; no enforcing Content-Security-Policy header is added.

The initial policy intentionally omits inline-script/style allowances so the browser can report those migration targets without breaking the page. It allows the currently inventoried CDN and font origins, while external image and connection origins remain reportable. Yandex frames are allowed in the report-only policy, but their nested network requests still need review.

The POST collector accepts legacy CSP reports and the Reporting API JSON format. It caps the request body at 16 KiB, accepts only JSON report content types, applies a global cache-backed rate limit, and logs only the directive and sanitized origins. It does not log full URLs, query strings, report samples, or visitor IP addresses. The report endpoint is excluded from unique-visit analytics.

To begin collection, set CSP_REPORT_ONLY_ENABLED=true in a staging environment and restart the web service. Review the Django application logs while testing all public pages and the Yandex map. Keep enforcement disabled until reports are understood, inline code has been migrated, and browser regression checks remain green.


## Inline-content and XSS sink inventory

The latest static template scan found 0 executable inline script blocks, 0 inline style blocks, 0 style attributes, 0 inline event-handler attributes, and 77 Alpine directive attributes. These are migration work for a strict CSP, not proof of an exploitable vulnerability by themselves.

Shared WOW/scroll initialization and the achievements, enrollment, partners, homepage, graduates, plan, and calendar scripts were moved into same-origin static JavaScript. Graduate year filters now use data attributes and delegated listeners instead of inline onclick handlers. The plan modal's dynamic course-material link was changed from x-html string construction to a normal anchor with a bound href. The remaining x-html use in the plan is for hard-coded, reviewed skill-description strings containing strong markup. Graduate contact markup is built with Django format_html/format_html_join, and contact URLs are separately validated before links are rendered. The remaining innerHTML use for graduate contacts receives only that generated safe markup; skill tags are created with textContent/innerText.


The news/events template now serializes modal data through Django's json_script filter and loads behavior from same-origin static JavaScript. The JSON data block is non-executable and is tracked separately by the asset auditor.

The news cards, article close control, and full-screen image viewer now use listeners registered by `static/js/events.js`; the events template no longer contains inline event-handler attributes.


The events calendar, graduate detail dialogs, and homepage schema image preview now use same-origin JavaScript event listeners and data attributes. Graduate details are carried in HTML-escaped data attributes rather than interpolated into executable JavaScript. Overlay handlers close only when the backdrop itself is clicked, so clicks inside dialog content do not need inline propagation-stopping code.
