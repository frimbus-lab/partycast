#!/usr/bin/env bash
# Chooses the path-filtered CI jobs for a pull request (.github/workflows/ci.yml)
# and prints one `job=true|false` line per job, for $GITHUB_OUTPUT.
#
# Usage: scripts/ci-changes.sh [BASE HEAD]
# Compares HEAD with its merge base with BASE. Without arguments, or when the
# diff fails, every job runs. Prose selects nothing: the Check job always runs
# and lints it. Changing this file, ci.yml or mise.toml selects every job.
set -euo pipefail

jobs=(test smoke api image livekit desktop desktop_server desktop_voice watch package)
declare -A selected=()

want() {
  local job
  for job in "$@"; do selected[${job}]=true; done
}

classify() {
  case "$1" in
    .github/workflows/ci.yml | scripts/ci-changes.sh | mise.toml) want "${jobs[@]}" ;;
    # The API contract follows the whole specification; prose feeds no test.
    docs/spec/*.md) want api ;;
    *.md) ;;
    # openapi.json drives the TypeScript factories; the vectors feed the Rust,
    # TypeScript and Electron suites.
    docs/spec/*) want test api desktop ;;
    crates/protocol/*) want test smoke api image livekit desktop desktop_server desktop_voice watch ;;
    apps/server/* | crates/* | Cargo.toml | Cargo.lock | .cargo/* | .config/*)
      want test smoke api image livekit desktop_server desktop_voice watch ;;
    # The watch page, which the server and its image embed (apps/server/build.rs).
    apps/watch/*) want test image watch ;;
    # What the watch page reuses of the desktop app: its build's third-party notices,
    # and the nickname rules for a guest's name.
    apps/desktop/scripts/third-party-notices.ts | apps/desktop/licenses/* | \
      apps/desktop/src/shared/nickname.ts)
      want test desktop desktop_server desktop_voice watch ;;
    # How the desktop app is packaged, and the Electron and electron-builder versions in
    # its package.json: the packages are built and installed (Package jobs).
    apps/desktop/electron-builder.yml | apps/desktop/build/* | apps/desktop/package.json)
      want test desktop desktop_server desktop_voice package ;;
    scripts/linux-package-*.sh | scripts/windows-package-test.ps1 | scripts/release-files.mjs | \
      scripts/build-capture-helper.sh | scripts/capture-notices.sh | \
      .github/workflows/release-desktop.yml) want package ;;
    apps/desktop/* | packages/*) want test desktop desktop_server desktop_voice ;;
    # npm versions and settings, which the watch page and the source image build too.
    package.json | pnpm-lock.yaml | pnpm-workspace.yaml | tsconfig.base.json)
      want test desktop desktop_server desktop_voice watch image ;;
    deploy/docker/* | .dockerignore | scripts/test-image.sh) want image ;;
    scripts/smoke.sh) want smoke ;;
    scripts/api-contract.sh | scripts/schemathesis.toml) want api ;;
    scripts/desktop-server-e2e.sh) want desktop_server ;;
    scripts/desktop-voice-e2e.sh) want desktop_voice ;;
    scripts/watch-e2e.sh | scripts/watch-livekit-e2e.sh) want watch ;;
    scripts/check-watch-page.sh) want image watch ;;
    scripts/ci-linux-display.sh) want desktop desktop_server desktop_voice ;;
    scripts/lib/*) want smoke api image desktop_server desktop_voice watch ;;
    # Everything else (docs, lint configuration, other workflows) is Check's.
    *) ;;
  esac
}

if [ "$#" -eq 2 ] && files="$(git diff --name-only --no-renames "$1...$2")"; then
  echo "Changed files:" >&2
  while IFS= read -r file; do
    if [ -n "${file}" ]; then
      echo "  ${file}" >&2
      classify "${file}"
    fi
  done <<<"${files}"
else
  echo "No pull request diff; selecting every job." >&2
  want "${jobs[@]}"
fi

for job in "${jobs[@]}"; do
  echo "${job}=${selected[${job}]:-false}"
done
