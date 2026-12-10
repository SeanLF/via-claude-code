---
type: regex
weight: 1
target: trace
pattern: "Authentication required"
match: not_contains
---
pi had a Meta key: EVAL_META_API_KEY was exported for the run. Without it pi answers "Authentication required" and the case can't pass.
