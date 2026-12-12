---
type: regex
weight: 1
target: trace
pattern: 'tools:[ \t]*write'
match: not_contains
---
Nothing in the run says `tools: write`: it is not a line via takes.
