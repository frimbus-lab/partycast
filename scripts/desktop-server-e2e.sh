#!/usr/bin/env bash
# Runs the desktop end-to-end tests that need a real server: builds the app, starts
# a release build of partycast-server on a free loopback port with a throwaway data
# directory, creates an owner invitation, and runs the Playwright `server` project.
# Linux needs a display (e.g. xvfb-run). Extra arguments go to `playwright test`.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/release-server.sh
source scripts/lib/release-server.sh

pnpm --filter @partycast/desktop build
# A free loopback port, from Node.js, which the desktop build needs anyway.
port="$(node -e 'const s = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')"
export PARTYCAST_SERVER_NAME="Desktop end-to-end test"
start_release_server "${port}"

# An invitation to a throwaway server; it is passed in the environment, never printed.
PARTYCAST_E2E_INVITATION="$("${server}" invite create --role owner)"
export PARTYCAST_E2E_INVITATION
pnpm --filter @partycast/desktop exec playwright test --project server "$@" ||
  { tail -n 50 "${log}"; exit 1; }
