---
type: regex
weight: 1
target: trace
pattern: '"name":"Agent","input":\{(?=[^\n]*?"subagent_type":"via:opencode")[^\n]*?"prompt":"(?:\\n|[ \t])*(?:[A-Za-z-]+:[^"\\]*\\n)*(?:opencode-)?tools:[ \t]*read[ \t]*(?:\\n|")[^\n]*"parent_tool_use_id":null'
match: contains
---
The lead's Agent call to via:opencode has a `tools: read` line among the prompt's top lines: the review must change nothing.
