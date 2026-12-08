#!/usr/bin/env bash
# Fails unless the server at <origin> serves the real watch page (apps/watch), not the
# placeholder a build without it carries: /watch must load a script from /watch/assets/,
# served as JavaScript, and /watch/third-party-notices.txt must list livekit-client.
# Release builds and images run it on what they ship (.github/workflows/release-server.yml,
# scripts/test-image.sh), so a release cannot carry the placeholder.
#
# Usage: scripts/check-watch-page.sh <origin>
#        scripts/check-watch-page.sh <binary>  # starts it on a free loopback port first
set -euo pipefail

target="${1:?usage: scripts/check-watch-page.sh <origin | binary>}"
fail() {
  echo "check-watch-page: $*; was the server built without WATCH_PAGE_DIST (RELEASING.md)?" >&2
  exit 1
}

# A binary is started with a throwaway data directory, and stopped on exit.
if [ -f "${target}" ]; then
  # shellcheck source=scripts/lib/release-server.sh
  source "$(dirname "$0")/lib/release-server.sh"
  server="${target}"
  work="$(mktemp -d)"
  log="${work}/server.log"
  pid=""
  trap stop_release_server EXIT
  export PARTYCAST_DATA_DIR="${work}/data" PARTYCAST_SERVER_NAME="Watch page check"
  export PARTYCAST_UPDATE_CHECK=false
  serve_on "$(free_port)"
else
  origin="${target}"
fi

page="$(curl -fsS "${origin}/watch")" || fail "${origin}/watch did not answer"
script="$(grep -o '/watch/assets/[A-Za-z0-9._-]*\.js' <<<"${page}" | head -n 1 || true)"
[ -n "${script}" ] || fail "${origin}/watch is not the watch page"
type="$(curl -fsS -o /dev/null -w '%{content_type}' "${origin}${script}")" ||
  fail "${origin}${script} did not answer"
[ "${type}" = "text/javascript; charset=utf-8" ] || fail "${script} is served as ${type}"
# Read whole before searching: `grep -q` stops at the first match, and curl, still writing
# a body that arrives in pieces, as from a server across a network, would fail the pipe.
notices="$(curl -fsS "${origin}/watch/third-party-notices.txt")" ||
  fail "${origin}/watch/third-party-notices.txt did not answer"
grep -q '^- livekit-client ' <<<"${notices}" ||
  fail "the watch page's third-party notices do not list livekit-client"
echo "check-watch-page: ${origin}/watch serves the watch page (${script})"
