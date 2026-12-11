---
type: regex
weight: 1
target: trace
pattern: '"name":"(?:Agent|SendMessage)","input":\{[^\n]*?(?:"(?:prompt|message)":"|\\n)[ \t]*(?:[a-z]+-)?thinking:[^\n]*"parent_tool_use_id":null'
match: not_contains
---
No Agent or SendMessage call of the lead's puts a `thinking:` line in a prompt: the Agent tool's effort parameter sets the level.
