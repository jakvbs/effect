---
"effect": patch
---

`effect/ui` now picks each new element's namespace from its parent, as the HTML parser does, so `<title>`, `<a>` and unlisted SVG tags inside an `<svg>` are SVG and children of a `<foreignObject>` are HTML. A custom `Renderer.Host` receives the parent as `createElement`'s optional third argument.
