#!/bin/bash
set -euo pipefail
mkdir -p src
printf '%s\n' 'export function total(items) {' '  return items.reduce((sum, item) => sum + item.price, 0)' '}' > src/cart.js
