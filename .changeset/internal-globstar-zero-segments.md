---
"@klnap/next-proxy-chain": patch
---

Fix internal `**` in path strings so it matches zero or more segments, as documented. `/api/**/edit` now matches `/api/edit` and `/api/products/edit`, `/**/edit` matches `/edit`, and `/api/**/**` matches `/api`. Consecutive globstars collapse into one, and several separated globstars no longer cost polynomial time on a non-matching path. Trailing `**`, `*`, `:param` and RegExp matchers are unchanged.
