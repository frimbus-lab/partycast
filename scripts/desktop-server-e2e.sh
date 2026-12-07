#!/usr/bin/env bash
# Runs the desktop end-to-end tests that need a real server: builds the app, then for
# each spec file of the Playwright `server` project (`e2e/*server.spec.ts`) starts a release build of
# partycast-server on a free loopback port with a throwaway data directory, and runs
# that file. Each attempt at a test makes its own invitations with the server's command
# line, and a retry starts the server afresh with no data (e2e/attempt.ts), so it
# finds nothing an earlier attempt used up. A fresh server per file keeps the files apart:
# the server limits sign-ins per client address, and every test signs in from
# loopback. Linux needs a display (e.g. xvfb-run). Extra arguments go to
# `playwright test`. A failing file does not stop the files after it.
#
# E2E_SPECS limits the run to some files (`e2e/<name>.server.spec.ts`,
# separated by spaces), and E2E_REPEAT=<n> runs each file n times, each
# time on a fresh server (scripts/e2e-repeat.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/release-server.sh
source scripts/lib/release-server.sh

pnpm --filter @partycast/desktop build
# The server under test carries the watch page, as a release does.
build_watch_page
export PARTYCAST_SERVER_NAME="Desktop end-to-end test"

# The server's binary, log and the file naming its process let a test make invitations,
# stop the server and start it again, on the same data (connection.server.spec.ts) or
# afresh (e2e/server-process.ts). They are not exported, since the next server would read
# every PARTYCAST_* variable as configuration; invitations never leave Playwright.
run_spec() {
  local spec="$1"
  shift
  start_release_server
  echo "${pid}" >"${work}/server.pid"
  trap stop_current_server EXIT
  PARTYCAST_E2E_SERVER_PIDFILE="${work}/server.pid" \
    PARTYCAST_E2E_SERVER_BIN="${PWD}/${server}" PARTYCAST_E2E_SERVER_LOG="${log}" \
    pnpm --filter @partycast/desktop exec playwright test "${spec}" --project=server "$@" ||
    { tail -n 50 "${log}"; status=1; }
  stop_current_server
  pid=""
}

# Every file of the `server` project (playwright.config.ts), each on its own server.
status=0
read -r -a specs <<<"${E2E_SPECS:-$(cd apps/desktop && echo e2e/*server.spec.ts)}"
for spec in "${specs[@]}"; do
  for _ in $(seq "${E2E_REPEAT:-1}"); do
    run_spec "${spec}" "$@"
  done
done
exit "${status}"
