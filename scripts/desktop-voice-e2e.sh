#!/usr/bin/env bash
# Runs the desktop voice end-to-end tests (`e2e/*livekit.spec.ts`) against a real LiveKit:
# starts LiveKit in a container on free loopback ports with a throwaway key, a release
# build of partycast-server with voice on in external mode, and the app, which joins a
# voice channel with a fake microphone, shares the virtual display, and turns on a fake
# camera. Linux only: the containers share the host's
# network. Needs Docker and a display (e.g. xvfb-run). Extra arguments go to
# `playwright test`. E2E_REPEAT=<n> runs the tests n times, each time
# against a fresh LiveKit and server, since a repeat would find the invitations
# used up (scripts/e2e-repeat.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/release-server.sh
source scripts/lib/release-server.sh

# The LiveKit release apps/server/tests/common/media.rs pins; keep the two in step.
image="livekit/livekit-server:v1.13.11@sha256:25cd902de7cacbd5f1f779f6a6ac1eae20ba8f56b0935934ce6b0ab80d1e3d20"
key="partycast-e2e"
# A throwaway secret for a LiveKit that lives on loopback for this run only.
secret="partycast-e2e-throwaway-loopback-only" # gitleaks:allow

pnpm --filter @partycast/desktop build

export PARTYCAST_SERVER_NAME="Desktop voice test"
export PARTYCAST_MEDIA__VOICE=true
export PARTYCAST_LIVEKIT__MODE=external

stop_livekit() { docker rm -f "${container}" >/dev/null 2>&1 || true; }

# Starts LiveKit in a container on free loopback ports, sending its webhooks to
# the server that will listen on server_port, and waits until it answers.
start_livekit() {
  server_port="$(free_port)"
  signaling_port="$(free_port)"
  media_port="$(free_port)"
  container="partycast-voice-e2e-${signaling_port}"
  trap stop_livekit EXIT

  docker run -d --rm --name "${container}" --network host -e LIVEKIT_CONFIG="
port: ${signaling_port}
bind_addresses: [\"127.0.0.1\"]
rtc:
  tcp_port: 0
  udp_port: ${media_port}
  node_ip: 127.0.0.1
  use_external_ip: false
keys:
  ${key}: ${secret}
webhook:
  api_key: ${key}
  urls: [\"http://127.0.0.1:${server_port}/livekit/webhook\"]
" "${image}" >/dev/null
  for _ in $(seq 1 100); do
    curl -fsS "http://127.0.0.1:${signaling_port}" >/dev/null 2>&1 && break
    sleep 0.2
  done
}

# Starts LiveKit and a server, runs the tests against them, and stops both.
run_voice() {
  start_livekit
  export PARTYCAST_LIVEKIT__URL="http://127.0.0.1:${signaling_port}"
  export PARTYCAST_LIVEKIT__API_KEY="${key}"
  export PARTYCAST_LIVEKIT__API_SECRET="${secret}"
  start_release_server "${server_port}"
  trap 'stop_release_server; stop_livekit' EXIT

  # An owner invitation for the app, and one for the test's own member, who seeds the
  # voice channel; one each used three times by the screen-share and camera tests, for
  # their own seeding member and their two apps; and one used four times by the voice view
  # test, for its seeding member and its three apps. Given to Playwright alone, never
  # printed.
  owner="$("${server}" invite create --role owner)"
  seeder="$("${server}" invite create --role owner)"
  share="$("${server}" invite create --role owner --uses 3)"
  camera="$("${server}" invite create --role owner --uses 3)"
  view="$("${server}" invite create --role owner --uses 4)"
  PARTYCAST_E2E_INVITATION="${owner}" PARTYCAST_E2E_UI_INVITATION="${seeder}" \
    PARTYCAST_E2E_SHARE_INVITATION="${share}" PARTYCAST_E2E_CAMERA_INVITATION="${camera}" \
    PARTYCAST_E2E_VIEW_INVITATION="${view}" \
    pnpm --filter @partycast/desktop exec playwright test --project=voice "$@" ||
    { tail -n 50 "${log}"; docker logs --tail 50 "${container}"; status=1; }
  stop_release_server
  stop_livekit
  pid=""
}

status=0
for _ in $(seq "${E2E_REPEAT:-1}"); do
  run_voice "$@"
done
exit "${status}"
