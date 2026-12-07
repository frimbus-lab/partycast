#!/usr/bin/env bash
# Fuzzes every documented HTTP endpoint of a release build of partycast-server
# with Schemathesis, checking status codes, headers and bodies against
# docs/spec/openapi.json. The server runs on a free loopback port with a
# throwaway data directory, signed in as an owner, with a little seeded data
# (scripts/schemathesis.toml says what for). Extra arguments go to
# `schemathesis run`.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/release-server.sh
source scripts/lib/release-server.sh

export PARTYCAST_SERVER_NAME="API contract test"
# Voice is on, so voice tokens are issued; nothing listens at the LiveKit
# URL, which token issuance never calls. The key is a throwaway. Watch links
# are on too, so their endpoints answer more than `feature_disabled`.
export PARTYCAST_MEDIA__VOICE=true
export PARTYCAST_MEDIA__WATCH_LINKS=true
export PARTYCAST_LIVEKIT__MODE=external
PARTYCAST_LIVEKIT__URL="http://127.0.0.1:$(free_port)"
export PARTYCAST_LIVEKIT__URL
export PARTYCAST_LIVEKIT__API_KEY=api-contract
export PARTYCAST_LIVEKIT__API_SECRET=api-contract-throwaway-not-a-secret
start_release_server

# An owner session for most operations, a member session for deleting
# messages, so that only the member's own messages can go, and a member
# session for signing out.
session() { "${client}" --print-token "$("${server}" invite create --role "$1")"; }
PARTYCAST_TOKEN="$(session owner)"
PARTYCAST_MEMBER_TOKEN="$(session member)"
PARTYCAST_SIGN_OUT_TOKEN="$(session member)"
# Members 4 to 8, whom kicking and banning act on (scripts/schemathesis.toml).
for _ in 4 5 6 7 8; do session member >/dev/null; done
# Exported only now: the server's command line refuses unknown PARTYCAST_* variables.
export PARTYCAST_TOKEN PARTYCAST_MEMBER_TOKEN PARTYCAST_SIGN_OUT_TOKEN
# Ephemeral tokens for a throwaway server, but keep them out of CI logs anyway.
if [ -n "${GITHUB_ACTIONS:-}" ]; then
  for token in "${PARTYCAST_TOKEN}" "${PARTYCAST_MEMBER_TOKEN}" "${PARTYCAST_SIGN_OUT_TOKEN}"; do
    echo "::add-mask::${token}"
  done
fi

# Posts `$3` to `$2` as the holder of token `$1`, and checks that the
# response starts with the id scripts/schemathesis.toml expects, `$4`.
seed() {
  local created
  created="$(curl -fsS -X POST "${origin}/api/v1$2" -H "Authorization: Bearer $1" \
    -H "Content-Type: application/json" -d "$3")"
  case "${created}" in
  "{\"id\":$4,"*) ;;
  *) echo "expected id $4 from POST $2: ${created}" >&2 && exit 1 ;;
  esac
}
# Message 1, which edits and reactions target, in a channel of its own so
# that deleting the default channels (`general` 1, `welcome` 2) leaves it alone.
seed "${PARTYCAST_TOKEN}" /channels '{"name":"edits","kind":"text"}' 3
# Channel 4, which voice tokens are issued for.
seed "${PARTYCAST_TOKEN}" /channels '{"name":"voice","kind":"voice"}' 4
seed "${PARTYCAST_TOKEN}" /channels/3/messages '{"content":"Edit and react to me"}' 1
# Messages 2 to 6, which the member may delete.
for id in 2 3 4 5 6; do
  seed "${PARTYCAST_MEMBER_TOKEN}" /channels/1/messages '{"content":"Delete me"}' "${id}"
done

st --config-file scripts/schemathesis.toml run docs/spec/openapi.json \
  --url "http://127.0.0.1:${PARTYCAST_LISTEN##*:}" "$@" ||
  { tail -n 50 "${log}"; exit 1; }
