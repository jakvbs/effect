---
"effect": patch
---

Add a configurable URL policy to `effect/ui/html` Markdown: the parser's `isAllowedUrl` option, `Markdown.allowUrlSchemes` to build a policy from schemes, and `Markdown.documentSchema` to encode and decode documents under that policy. The default policy is unchanged.
