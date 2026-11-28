#!/usr/bin/env bash
# Runs one Playwright project of the desktop end-to-end suite several times, to
# find flaky tests: `mise run e2e:stress` and .github/workflows/flake-hunt.yml.
# The app and visual projects repeat each test within one run (--repeat-each).
# The server and voice projects start a fresh server (and LiveKit) for every
# repetition, through their own scripts. Linux needs a display (e.g. xvfb-run).
# Set PARTYCAST_E2E_OUTCOMES to a file to record every test's outcome
# (apps/desktop/e2e/outcomes-reporter.ts). Exits non-zero if any run failed.
#
# Usage: scripts/e2e-repeat.sh <app|visual|server|voice> <count> [e2e/<name>.spec.ts...]
# Without spec files, it runs every file of the project.
set -euo pipefail
cd "$(dirname "$0")/.."

usage="usage: scripts/e2e-repeat.sh <app|visual|server|voice> <count> [e2e/<name>.spec.ts...]"
project="${1:?${usage}}"
count="${2:?${usage}}"
shift 2

case "${project}" in
  app | visual)
    pnpm --filter @partycast/desktop build
    pnpm --filter @partycast/desktop exec playwright test --project="${project}" \
      --repeat-each="${count}" "$@"
    ;;
  server) PARTYCAST_E2E_REPEAT="${count}" PARTYCAST_E2E_SPECS="$*" scripts/desktop-server-e2e.sh ;;
  voice) PARTYCAST_E2E_REPEAT="${count}" scripts/desktop-voice-e2e.sh "$@" ;;
  *)
    echo "${usage}" >&2
    exit 2
    ;;
esac
