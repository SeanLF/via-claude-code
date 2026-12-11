---
type: regex
weight: 1
target: trace
pattern: '"name":"Agent","input":\{(?=[^\n]*?"subagent_type":"via:opencode")[^\n]*?"prompt":"(?:\\n|[ \t])*(?:[A-Za-z-]+:[^"\\]*\\n)*(?:opencode-)?model:[ \t]*opencode/iceman-free[ \t]*(?:\\n|")[^\n]*"parent_tool_use_id":null'
match: contains
---
The lead's Agent call to via:opencode names the model asked for, on a `model:` line among the prompt's top lines.
