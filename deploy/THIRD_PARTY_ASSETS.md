# Browser third-party asset inventory

CI runs `scripts/audit-third-party-assets.py` to prevent unreviewed browser origins and report missing Subresource Integrity (SRI). An allowlisted host is not automatically considered safe.

| Origin | Use | Concern |
|---|---|---|
| `fonts.googleapis.com` / `fonts.gstatic.com` | Montserrat | External availability and visitor metadata |
| `cdnjs.cloudflare.com` | Font Awesome, animate.css, WOW.js, jQuery | Pinned versions, no SRI yet |
| `cdn.jsdelivr.net` | Tailwind CSS 2.2.19, Alpine.js 3.17.6 | Legacy Tailwind CDN; Alpine standard build uses dynamic evaluation |
| `yandex.ru` | Embedded map | Must remain functional |

The `taplink.io` destination on the contact page is a normal outbound hyperlink, not an automatically loaded browser asset; it is therefore not part of the asset-origin allowlist.

## CSP rollout constraints

Do not enable an enforcing CSP until inline script blocks are moved to static files or receive per-response nonces, Alpine runtime compatibility is addressed, and the Yandex map requirements are tested. The homepage contains inline scripts and Alpine expressions. An incomplete policy can disable navigation, animations, map rendering, or page interactions.

The current audit therefore guards origins and reports missing SRI instead of deploying a knowingly incomplete CSP. Next steps: self-host stable assets where licensing permits, add verified SRI to remaining cross-origin assets, replace inline scripts with static modules, then introduce CSP in report-only mode before enforcement.

External fonts, CDNs, map providers, and embedded services can receive visitor network metadata when the browser loads them. Prefer self-hosting assets that do not need a third-party runtime.
