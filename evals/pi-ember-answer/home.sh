#!/bin/bash
set -euo pipefail
mkdir -p "$HOME/.pi/agent"
printf '%s\n' '{"providers":{"meta":{"apiKey":"$EVAL_META_API_KEY"}}}' > "$HOME/.pi/agent/models.json"
