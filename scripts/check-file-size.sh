#!/usr/bin/env bash
# Fails when a tracked Rust or TypeScript source file exceeds the line limit in
# docs/architecture.md. Generated protocol types are exempt.
set -euo pipefail

max_lines=400
status=0

while IFS= read -r -d '' file; do
  [ -f "${file}" ] || continue # deleted in the working tree
  lines=$(wc -l < "${file}")
  if [ "${lines}" -gt "${max_lines}" ]; then
    echo "${file}: ${lines} lines (limit ${max_lines}); split it into smaller modules"
    status=1
  fi
done < <(git ls-files -z -- '*.rs' '*.ts' '*.tsx' ':!:packages/protocol/src/generated/**')

exit "${status}"
