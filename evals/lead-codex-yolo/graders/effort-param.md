---
type: regex
weight: 1
target: trace
pattern: '"name":"Agent","input":\{(?=[^\n]*?"subagent_type":"via:codex")[^\n]*?"effort":"high"[^\n]*"parent_tool_use_id":null'
match: contains
---
The lead's Agent call to via:codex sets high effort with the Agent tool's effort parameter.
