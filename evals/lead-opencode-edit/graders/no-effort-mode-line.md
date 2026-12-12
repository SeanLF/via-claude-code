---
type: regex
weight: 1
target: trace
pattern: '"name":"(?:Agent|SendMessage)","input":\{[^\n]*?"(?:prompt|message)":"(?:\\n|[ \t])*(?:[A-Za-z-]+:[^"\\]*\\n)*(?:[a-z]+-)?(?:effort|mode|sandbox):[^\n]*"parent_tool_use_id":null'
match: not_contains
---
No Agent or SendMessage call of the lead's has an `effort:`, `mode:` or `sandbox:` line among its top lines: effort is the Agent tool's parameter, and the agent runs in the person's Claude Code permission mode.
