#!/usr/bin/env bash
# The opt-in pre-push hook (lefthook.yml): in a few minutes, what CI's Check job
# would most likely reject, chosen from what HEAD changes against origin/main.
# It runs the generated-file drift checks, the linters for the kinds of file
# changed, and only the unit tests those changes can affect: Vitest's
# `--changed` in each package, and nextest on the changed crates and every
# crate that depends on them. Without a merge base with origin/main, or after
# a workspace-wide change, it runs the full test:js or test:rust instead. It
# skips coverage and the slower jobs; `mise run ci:local` runs all of CI.
# A change under apps/client runs that workspace's own lint and tests instead.
# Skip it once with `git push --no-verify` or `LEFTHOOK=0 git push`.
set -euo pipefail
cd "$(dirname "$0")/.."

trap 'echo "pre-push: failed; fix it, or skip the hook once with git push --no-verify" >&2' ERR

declare -A want=()
crates=()

mark() {
  local kind
  for kind in "$@"; do want[${kind}]=1; done
}

# The package name of the crate that contains a file, if any.
crate_of() {
  local dir
  dir="$(dirname "$1")"
  while [ "${dir}" != . ] && [ ! -f "${dir}/Cargo.toml" ]; do dir="$(dirname "${dir}")"; done
  if [ "${dir}" != . ]; then sed -n 's/^name = "\(.*\)"$/\1/p' "${dir}/Cargo.toml" | head -n 1; fi
}

classify() {
  local crate
  # PartyCast Client Rust is a Cargo workspace of its own (ADR 0039): its crates
  # are not in the root workspace, and its own tasks check it.
  case "$1" in
    apps/client/Cargo.lock | apps/client/deny.toml)
      mark client client_deps
      return
      ;;
    apps/client/*)
      mark client
      return
      ;;
  esac
  case "$1" in
    mise.toml | lefthook.yml | scripts/pre-push.sh) mark rust rust_all js js_all drift actions shell docker deps ;;
    Cargo.toml | Cargo.lock | .cargo/* | .config/* | clippy.toml | rustfmt.toml | deny.toml) mark rust rust_all drift ;;
    pnpm-lock.yaml | pnpm-workspace.yaml | package.json | tsconfig.base.json) mark js js_all ;;
  esac
  case "$1" in
    *.ts | *.tsx | *.js | *.mjs | *.cjs | *.json | *.jsonc | *.css | *.html) mark js ;;
    .github/workflows/*) mark actions ;;
    *.sh) mark shell ;;
    deploy/docker/* | .dockerignore) mark docker ;;
  esac
  case "$1" in
    docs/spec/*.md) ;;
    docs/spec/* | packages/protocol/src/generated/*) mark drift ;;
    Cargo.lock | deny.toml) mark deps ;;
  esac
  crate="$(crate_of "$1")"
  if [ -n "${crate}" ]; then
    mark rust drift
    crates+=("${crate}")
  fi
}

step() {
  local start=${SECONDS}
  echo "pre-push: $*"
  "$@"
  echo "pre-push: done in $((SECONDS - start))s: $*"
}

base="$(git merge-base origin/main HEAD 2>/dev/null || true)"
if [ -z "${base}" ]; then
  echo "pre-push: no merge base with origin/main; checking everything"
  mark rust rust_all js js_all drift actions shell docker deps
else
  while IFS= read -r file; do
    if [ -n "${file}" ]; then classify "${file}"; fi
  done < <(git diff --name-only --no-renames "${base}" HEAD)
fi

if [ -n "${want[drift]:-}" ]; then
  step mise run protocol:check
  step mise run vectors:check
  step mise run openapi:check
fi
step mise run lint:typos
step mise run lint:size
step mise run lint:secrets
if [ -n "${want[rust]:-}" ]; then step mise run lint:rust; fi
if [ -n "${want[js]:-}" ]; then step mise run lint:js; fi
if [ -n "${want[actions]:-}" ]; then step mise run lint:actions; fi
if [ -n "${want[shell]:-}" ]; then step mise run lint:shell; fi
if [ -n "${want[docker]:-}" ]; then step mise run lint:docker; fi
if [ -n "${want[deps]:-}" ]; then
  step mise run lint:age
  step mise run lint:deny
fi

if [ -n "${want[js_all]:-}" ]; then
  step mise run test:js
elif [ -n "${want[js]:-}" ]; then
  step pnpm -r --if-present run test --changed "${base}" --passWithNoTests
fi
if [ -n "${want[rust_all]:-}" ]; then
  step mise run test:rust
elif [ "${#crates[@]}" -gt 0 ]; then
  filter="$(printf 'rdeps(%s)\n' "${crates[@]}" | sort -u | paste -sd '|')"
  step cargo nextest run --locked --workspace -E "${filter}"
fi
if [ -n "${want[client_deps]:-}" ]; then
  step mise run client:age
  step mise run client:deny
fi
if [ -n "${want[client]:-}" ]; then
  step mise run client:lint
  step mise run client:test
fi
echo "pre-push: passed in ${SECONDS}s"
