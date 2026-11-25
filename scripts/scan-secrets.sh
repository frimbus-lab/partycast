#!/usr/bin/env bash
# Scans for secrets with gitleaks: every commit reachable from HEAD, then the
# working tree. The working-tree scan covers exactly what git would commit
# (tracked files plus untracked files .gitignore does not exclude), so local
# `.env` files and build output are never read. Findings are redacted.
set -euo pipefail

gitleaks git --no-banner --redact --verbose --log-opts="--full-history --diff-filter=tuxdb HEAD" .

tree="$(mktemp -d)"
trap 'rm -rf "${tree}"' EXIT
git ls-files -z --cached --others --exclude-standard |
  while IFS= read -r -d '' file; do
    if [ -f "${file}" ]; then printf '%s\0' "${file}"; fi
  done |
  tar --null -T - -cf - | tar -xf - -C "${tree}"
# Scan from inside the copy so fingerprints are relative and `.gitleaksignore`
# entries match.
(cd "${tree}" && gitleaks dir --no-banner --redact --verbose .)
