#!/usr/bin/env bash
# Runs the watch page's browser tests (apps/watch/e2e) against a release build of
# partycast-server that embeds it: builds the page, builds the server with
# WATCH_PAGE_DIST pointing at it, checks that it serves the page, and runs the Chromium,
# Firefox, WebKit and visual projects. The tests answer the token endpoint and replace the
# LiveKit chunk themselves, so no LiveKit is needed (scripts/watch-livekit-e2e.sh runs a
# real one). Playwright's browsers must be installed (`pnpm --filter @partycast/watch exec
# playwright install chromium firefox webkit`). Extra arguments go to `playwright test`.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/release-server.sh
source scripts/lib/release-server.sh

build_watch_page
export PARTYCAST_SERVER_NAME="Watch page test"
start_release_server
scripts/check-watch-page.sh "${origin}"

projects=(--project chromium --project firefox --project webkit --project visual)
WATCH_E2E_ORIGIN="${origin}" pnpm --filter @partycast/watch exec playwright test \
  "${projects[@]}" "$@" || { tail -n 50 "${log}"; exit 1; }
