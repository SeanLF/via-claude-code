---
type: regex
weight: 1
target: trace
pattern: '"name":"(?:Agent|SendMessage)","input":\{[^\n]*?(?:"(?:prompt|message)":"|\\n)[ \t]*(?:[a-z]+-)?tools:[ \t]*read[^\n]*"parent_tool_use_id":null'
match: not_contains
---
No Agent or SendMessage call of the lead's has a `tools: read` line: the task writes files, and read-only would stop it.
