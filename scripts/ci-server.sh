#!/usr/bin/env bash
# Builds once what the scripts that drive a release partycast-server would each
# build for themselves (scripts/lib/release-server.sh), and copies it to
# <directory>:
#   partycast-server        without the watch page, as smoke.sh and
#                           api-contract.sh build it
#   partycast-server-watch  with the watch page, as the desktop server and voice
#                           suites and the watch page's own tests build it
#   protocol_client         the protocol client
# CI's Release server job uploads the directory, and the jobs after it run these
# instead of compiling: RELEASE_SERVER_BIN and PROTOCOL_CLIENT_BIN name them
# (.github/workflows/ci.yml). Needs pnpm and the watch page's dependencies.
#
# Usage: scripts/ci-server.sh <directory>
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/release-server.sh
source scripts/lib/release-server.sh

out="${1:?usage: scripts/ci-server.sh <directory>}"
# This script builds: nothing built earlier, and no page until the second server.
unset RELEASE_SERVER_BIN PROTOCOL_CLIENT_BIN WATCH_PAGE_DIST
mkdir -p "${out}"

build_release_server
cp "${server}" "${out}/partycast-server"
cp "${client}" "${out}/protocol_client"

# The server alone again, now with the page; the client does not depend on it.
build_watch_page
build_server_binary
cp "${server}" "${out}/partycast-server-watch"
scripts/check-watch-page.sh "${out}/partycast-server-watch"
