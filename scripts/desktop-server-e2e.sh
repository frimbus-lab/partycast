#!/usr/bin/env bash
# Runs the desktop end-to-end tests that need a real server: builds the app, then for
# each spec file of the Playwright `server` project (`e2e/*server.spec.ts`) starts a release build of
# partycast-server on a free loopback port with a throwaway data directory, creates
# invitations, and runs that file. A fresh server per file keeps the files apart:
# the server limits sign-ins per client address, and every test signs in from
# loopback. Linux needs a display (e.g. xvfb-run). Extra arguments go to
# `playwright test`. A failing file does not stop the files after it.
#
# PARTYCAST_E2E_SPECS limits the run to some files (`e2e/<name>.server.spec.ts`,
# separated by spaces), and PARTYCAST_E2E_REPEAT=<n> runs each file n times, each
# time on a fresh server, since a repeat on the same server would find its
# invitations used up (scripts/e2e-repeat.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/release-server.sh
source scripts/lib/release-server.sh

pnpm --filter @partycast/desktop build
export PARTYCAST_SERVER_NAME="Desktop end-to-end test"

# Invitations to the throwaway server go to Playwright alone, never printed: an owner
# invitation for each file, and a member invitation that the join flow's second
# profile pastes. They are not exported, since the next server would read every
# PARTYCAST_* variable as configuration. The server's process, binary and log let a
# file stop the server and start it again on the same data (connection.server.spec.ts).
run_spec() {
  local spec="$1" owner ui member
  shift
  start_release_server "$(free_port)"
  owner="$("${server}" invite create --role owner)"
  ui="$("${server}" invite create --role owner)"
  member="$("${server}" invite create --role member --uses 5)"
  PARTYCAST_E2E_INVITATION="${owner}" PARTYCAST_E2E_UI_INVITATION="${ui}" \
    PARTYCAST_E2E_MEMBER_INVITATION="${member}" \
    PARTYCAST_E2E_SERVER_PID="${pid}" PARTYCAST_E2E_SERVER_BIN="${PWD}/${server}" \
    PARTYCAST_E2E_SERVER_LOG="${log}" \
    pnpm --filter @partycast/desktop exec playwright test "${spec}" --project=server "$@" ||
    { tail -n 50 "${log}"; status=1; }
  stop_release_server
  pid=""
}

# Every file of the `server` project (playwright.config.ts), each on its own server.
status=0
read -r -a specs <<<"${PARTYCAST_E2E_SPECS:-$(cd apps/desktop && echo e2e/*server.spec.ts)}"
for spec in "${specs[@]}"; do
  for _ in $(seq "${PARTYCAST_E2E_REPEAT:-1}"); do
    run_spec "${spec}" "$@"
  done
done
exit "${status}"
