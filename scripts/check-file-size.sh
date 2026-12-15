#!/usr/bin/env bash
# Fails when a tracked Rust or TypeScript file has more lines of code than the
# limit in docs/architecture.md. Blank lines and comment lines do not count, so
# documenting code never forces a split. Test files get twice the limit: a
# suite reads best in one place. Generated protocol types and the translation
# dictionaries, which are data, are exempt.
set -euo pipefail

max_lines=400
max_test_lines=800

files=()
while IFS= read -r -d '' file; do
  [ -f "${file}" ] || continue # deleted in the working tree
  files+=("${file}")
done < <(git ls-files -z -- '*.rs' '*.ts' '*.tsx' ':!:packages/protocol/src/generated/**')

[ "${#files[@]}" -gt 0 ] || exit 0

awk -v max="${max_lines}" -v max_test="${max_test_lines}" '
  function is_dictionary(path) {
    return path ~ /\/i18n\/([a-z-]+-)?(en|pt-BR)(-[a-z-]+)?\.ts$/
  }
  function is_test(path) {
    return path ~ /\.(test|spec)\.tsx?$/ || path ~ /\/(tests|properties|arbitrary|test_support)\.rs$/ \
      || path ~ /(^|\/)(tests|e2e|test-support)\//
  }
  function report(   limit) {
    if (path == "" || is_dictionary(path)) {
      return
    }
    limit = is_test(path) ? max_test : max
    if (count > limit) {
      printf "%s: %d lines of code (limit %d); split it into smaller modules\n", path, count, limit
      status = 1
    }
  }
  FNR == 1 { report(); path = FILENAME; count = 0; in_block = 0 }
  {
    line = $0
    sub(/^[ \t]+/, "", line)
    if (in_block) {
      if (line ~ /\*\//) {
        in_block = 0
      }
      next
    }
    if (line == "" || line ~ /^\/\//) {
      next
    }
    if (line ~ /^\/\*/) {
      if (line !~ /\*\//) {
        in_block = 1
      }
      next
    }
    count++
  }
  END { report(); exit status }
' "${files[@]}"
