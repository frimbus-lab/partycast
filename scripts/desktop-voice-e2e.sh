#!/usr/bin/env bash
# Runs the desktop voice end-to-end tests (`e2e/*livekit.spec.ts`) against a real LiveKit:
# starts LiveKit in a container on free loopback ports with a throwaway key, a release
# build of partycast-server with voice on in external mode, and the app, which joins a
# voice channel with a fake microphone, shares the virtual display, turns on a fake
# camera, and lets a browser guest watch the share by a watch link. Linux only: the
# containers share the host's network. Needs Docker and a display (e.g. xvfb-run), and
# Playwright's Chromium for the guest. Extra arguments go to
# `playwright test`. E2E_REPEAT=<n> runs the tests n times, each time
# against a fresh LiveKit and server (scripts/e2e-repeat.sh). Each attempt at a test
# makes its own invitations, and every attempt after the first starts the server afresh
# with no data, so a retry finds nothing an earlier one used up (e2e/attempt.ts).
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
# The server under test carries the watch page, as a release does.
build_watch_page

export PARTYCAST_SERVER_NAME="Desktop voice test"
export PARTYCAST_MEDIA__VOICE=true
# Watch links are off by default; the watch link spec needs them (docs/hosting.md).
export PARTYCAST_MEDIA__WATCH_LINKS=true
export PARTYCAST_LIVEKIT__MODE=external

stop_livekit() { docker rm -f "${container}" >/dev/null 2>&1 || true; }

# LiveKit advertises this machine's own interface address, not loopback, as
# watch-livekit-e2e.sh explains: the watch link spec's guest is a browser page that asks
# for no microphone, so Chromium hides its host candidates behind mDNS names and LiveKit
# could reach it only through its address as a STUN server sees it, which behind a NAT
# (GitHub's runners) fails. The app opens a microphone, so Chromium offers it its real
# host addresses, and it reaches an interface address as it reached loopback.
# VOICE_E2E_NODE_IP overrides it, for a machine whose route out is public: give it an
# address that is not, such as a tailnet one.
# LiveKit also listens on that address alone (rtc.ips). LiveKit 1.13.11 listens on every
# interface, here the network card and Docker's bridge, maps each to node_ip, and keeps
# for a participant only the first of those equal candidates, in an order it draws once
# when it starts (mediatransportutil's NewMultiPortsUDPMux ranges over a map). When the
# bridge came first, checks sent to node_ip reached a socket that was not listening for
# the participant, and a page that hides its own addresses, as the guest's does, could
# not connect, on every attempt against such a start (2 of 10 starts in the experiment of
# pull request #97, and none of 10 with this setting).
node_ip="${VOICE_E2E_NODE_IP:-$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')}"
[ -n "${node_ip}" ] || { echo "desktop-voice-e2e: no interface address for LiveKit" >&2; exit 1; }

# Starts LiveKit in a container on free loopback ports, sending its webhooks to
# the server that will listen on server_port, and waits until it answers.
start_livekit() {
  { read -r server_port && read -r signaling_port && read -r media_port; } < <(free_ports 3)
  container="partycast-voice-e2e-${signaling_port}"
  trap stop_livekit EXIT

  docker run -d --rm --name "${container}" --network host -e LIVEKIT_CONFIG="
port: ${signaling_port}
bind_addresses: [\"127.0.0.1\"]
rtc:
  tcp_port: 0
  udp_port: ${media_port}
  node_ip: ${node_ip}
  use_external_ip: false
  ips:
    includes: [\"${node_ip}/32\"]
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
  echo "${pid}" >"${work}/server.pid"
  trap 'stop_current_server; stop_livekit' EXIT

  # What a test needs to make its invitations and start the server afresh
  # (e2e/server-process.ts); invitations never leave Playwright.
  PARTYCAST_E2E_SERVER_PIDFILE="${work}/server.pid" \
    PARTYCAST_E2E_SERVER_BIN="${PWD}/${server}" PARTYCAST_E2E_SERVER_LOG="${log}" \
    pnpm --filter @partycast/desktop exec playwright test --project=voice "$@" ||
    { tail -n 50 "${log}"; docker logs --tail 50 "${container}"; status=1; }
  stop_current_server
  stop_livekit
  pid=""
}

status=0
for _ in $(seq "${E2E_REPEAT:-1}"); do
  run_voice "$@"
done
exit "${status}"
