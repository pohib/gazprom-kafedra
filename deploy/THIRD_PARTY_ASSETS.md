# Browser third-party asset inventory

CI runs \`scripts/audit-third-party-assets.py\` to inventory statically declared browser requests, check HTTPS and reviewed origins, and report missing Subresource Integrity (SRI). The audit covers template resource attributes (\`src\`, \`srcset\`, \`poster\`, \`data\`), external stylesheets/scripts, inline CSS \`url()\`, and external URLs found in a subset of inline JavaScript patterns. It also scans static CSS files.

A clean audit does **not** prove that runtime-generated requests are complete: Alpine-bound attributes, dynamically constructed URLs, remote CSS imports, and requests initiated inside third-party scripts still need browser/network inspection. Allowlisting an origin is not an approval of every resource it serves.

| Origin | Current use | Assessment / next action |
|---|---|---|
| \`fonts.googleapis.com\` / \`fonts.gstatic.com\` | Montserrat stylesheet and font files | Consider self-hosting Montserrat to remove a third-party request and reduce visitor metadata exposure. SRI on the stylesheet does not pin the font files it imports. |
| \`cdnjs.cloudflare.com\` | Font Awesome 6.0.0-beta3, animate.css 4.1.1, WOW.js 1.1.2, jQuery 3.6.0 | Versions are pinned. Add SRI only from hashes verified against the exact served bytes; do not copy hashes from unrelated examples. |
| \`cdn.jsdelivr.net\` | Tailwind CSS 2.2.19, Alpine.js 3.17.6 | Tailwind's browser CDN build is legacy and should be replaced with a generated local stylesheet. Alpine's standard build uses dynamic evaluation and complicates a strict CSP; assess the CSP-compatible build against all current expressions before changing it. |
| \`yandex.ru\` | Embedded map on the homepage | Keep the map working; validate its full frame/network requirements in a real browser before narrowing CSP \`frame-src\`, \`img-src\`, or \`connect-src\`. |

## SRI status

The current production template has external script and stylesheet references without SRI. This audit reports them but does not insert hashes. Before adding an integrity value, compute or obtain it from the exact immutable asset version and independently verify it against the bytes fetched from the URL. Include \`crossorigin="anonymous"\` for cross-origin SRI resources. Font files loaded by a stylesheet are separate requests and are not protected by the stylesheet's integrity attribute.

## CSP Report-Only rollout

CSP is not enabled yet. The homepage contains inline scripts, inline event handlers, Alpine expressions, and an embedded Yandex map. The shared base template also initializes WOW.js inline. A policy that omits these cases will produce violations and may break functionality once enforced.

Safe rollout sequence:
1. Complete static and runtime request inventory on the home, partners, news, graduates, calendar, and admin-facing pages.
2. Self-host stable CSS/JS where practical; add independently verified SRI to remaining immutable CDN assets.
3. Move inline scripts and event handlers into static files or introduce per-response nonces. Evaluate Alpine's CSP-compatible build with a regression suite.
4. Add a report collector that validates and size-limits incoming reports, avoids logging full URLs or user-controlled samples, and rate-limits abusive submissions.
5. Enable a deliberately broad \`Content-Security-Policy-Report-Only\` header behind an environment flag. Review real reports and browser behavior before tightening directives.
6. Only consider enforcement after violations are understood and the full UI has been tested.

Do not deploy a strict or enforcing policy based only on the current static scan. Third-party fonts, CDNs, map providers, and embedded services can receive visitor network metadata when loaded.
