---
"effect": patch
"@effect/ui-devtools": patch
---

Add `Step.runWhile` and `InitStep.runWhile` in `effect/ui` to scope Command runs to a Model predicate and interrupt them with reason `"while"` (dropping held replies) when the predicate stops holding.
