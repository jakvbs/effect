---
"effect": patch
---

Make `Ssr.ssr` fail with `SsrError` when a server-rendered instance's state holds a `Schema.Redacted`, and add an `allowRedacted` option to opt specific paths or all paths out.
