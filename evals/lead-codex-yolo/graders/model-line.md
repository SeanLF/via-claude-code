---
type: regex
weight: 1
target: trace
pattern: '"name":"Agent","input":\{(?=[^\n]*?"subagent_type":"via:codex")[^\n]*?"prompt":"(?:\\n|[ \t])*(?:[A-Za-z-]+:[^"\\]*\\n)*(?:codex-)?model:[ \t]*gpt-6\.3-astra[ \t]*(?:\\n|")[^\n]*"parent_tool_use_id":null'
match: contains
---
The lead's Agent call to via:codex names the model asked for, on a `model:` line among the prompt's top lines.
