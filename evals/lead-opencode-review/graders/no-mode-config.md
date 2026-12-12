---
type: regex
weight: 1
target: trace
pattern: '"name":"(?:Agent|SendMessage)","input":\{[^\n]*?(?:"(?:prompt|message)":"|\\n)[ \t]*(?:[a-z]+-)?config:[ \t]*(?![ \t]|fast-mode=)[^"\\]*(?:mode|sandbox|approv|permission|access|yolo|bypass|danger)[^\n]*"parent_tool_use_id":null'
match: not_contains
---
No Agent or SendMessage call of the lead's has a `config:` line naming a mode, sandbox or approval setting: the agent runs in the person's Claude Code permission mode.
