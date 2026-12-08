#!/usr/bin/env bash
# Runs the watch page's real-LiveKit browser test (apps/watch/e2e/*.livekit.spec.ts): starts
# LiveKit in a container on free ports with a throwaway key, a release build of
# partycast-server that embeds the page, with voice on in external mode so that it proxies
# LiveKit's signaling under /rtc and its page policy allows LiveKit's own address, and
# then the test, which publishes a generated screen share into a room and watches it from
# the page. Linux only: the container shares the host's network. Needs Docker and
# Playwright's Chromium. Extra arguments go to `playwright test`.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/release-server.sh
source scripts/lib/release-server.sh

# The LiveKit release apps/server/tests/common/media.rs pins; keep the two in step.
image="livekit/livekit-server:v1.13.11@sha256:25cd902de7cacbd5f1f779f6a6ac1eae20ba8f56b0935934ce6b0ab80d1e3d20"
key="partycast-watch-e2e"
# A throwaway secret for a LiveKit that lives on loopback for this run only.
secret="partycast-watch-e2e-throwaway-loopback-only" # gitleaks:allow

build_watch_page
export PARTYCAST_SERVER_NAME="Watch page LiveKit test"
export PARTYCAST_MEDIA__VOICE=true
export PARTYCAST_MEDIA__SCREEN_SHARE=true
export PARTYCAST_LIVEKIT__MODE=external

# LiveKit advertises this machine's own interface address, not loopback. The watch page
# never asks for a camera or microphone, so Chromium hides its host candidates behind
# mDNS names LiveKit cannot resolve, and offers otherwise only its address as a STUN
# server sees it, which behind a NAT (GitHub's runners) LiveKit cannot reach; and
# Chromium sends no checks from its interface to a loopback candidate. With an
# interface address the browser checks LiveKit directly and LiveKit learns its address
# from those checks, as against a real deployment. (The desktop voice tests can keep
# loopback: their app opens a microphone, after which Chromium offers its real host
# addresses.) WATCH_E2E_NODE_IP overrides it, for a machine whose route out is public.
node_ip="${WATCH_E2E_NODE_IP:-$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')}"
[ -n "${node_ip}" ] || { echo "watch-livekit-e2e: no interface address for LiveKit" >&2; exit 1; }

{ read -r server_port && read -r signaling_port && read -r media_port; } < <(free_ports 3)
container="partycast-watch-e2e-${signaling_port}"
stop_livekit() { docker rm -f "${container}" >/dev/null 2>&1 || true; }
trap stop_livekit EXIT

# Starts LiveKit; "$1" is extra lines for its rtc section.
start_livekit() {
  docker rm -f "${container}" >/dev/null 2>&1 || true
  docker run -d --rm --name "${container}" --network host -e LIVEKIT_CONFIG="
port: ${signaling_port}
bind_addresses: [\"127.0.0.1\"]
rtc:
  tcp_port: 0
  udp_port: ${media_port}
  node_ip: ${node_ip}
  use_external_ip: false
${1:-}
keys:
  ${key}: ${secret}
" "${image}" >/dev/null
  for _ in $(seq 1 100); do
    curl -fsS "http://127.0.0.1:${signaling_port}" >/dev/null 2>&1 && break
    sleep 0.2
  done
}
start_livekit ""

export PARTYCAST_LIVEKIT__URL="http://127.0.0.1:${signaling_port}"
export PARTYCAST_LIVEKIT__API_KEY="${key}"
export PARTYCAST_LIVEKIT__API_SECRET="${secret}"
echo "DIAG node_ip=${node_ip} signaling=${signaling_port} media=${media_port}"
ip -4 addr || true
ip route || true
ip -4 route get "${node_ip}" || true
sudo nft list ruleset 2>/dev/null | head -60 || true
sudo iptables -S 2>/dev/null | head -40 || true
ss -ulnp 2>/dev/null | head -30 || true
curl -s --max-time 5 https://api.ipify.org || true; echo " <- public address"
# A UDP packet from an unbound socket to this machine's own interface address, as the
# browser sends LiveKit its checks.
python3 - "${node_ip}" <<'PY' || true
import socket, sys
ip = sys.argv[1]
server = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
server.bind((ip, 0))
server.settimeout(3)
port = server.getsockname()[1]
client = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
client.sendto(b"ping", (ip, port))
try:
    data, source = server.recvfrom(16)
    print("DIAG udp self-test: received", data, "from", source, "on", ip, port)
except Exception as error:
    print("DIAG udp self-test FAILED:", error, "on", ip, port)
PY
start_release_server "${server_port}"
trap 'stop_release_server; stop_livekit' EXIT
scripts/check-watch-page.sh "${origin}"

run_once() {
  WATCH_E2E_ORIGIN="${origin}" WATCH_E2E_LIVEKIT_URL="ws://127.0.0.1:${signaling_port}" \
    WATCH_E2E_LIVEKIT_KEY="${key}" WATCH_E2E_LIVEKIT_SECRET="${secret}" \
    pnpm --filter @partycast/watch exec playwright test --project livekit -g "moving screen share" \
    >"${work:-/tmp}/diag-run.log" 2>&1
}
# The experiment: LiveKit lists its listening addresses in an order it draws once when it
# starts. Start it ten times as the script does today, then ten times listening only on
# the node address, and run one test against each start.
for filter in "" "  ips:
    includes: [\"${node_ip}/32\"]"; do
  passed=0; failed=0; outcomes=""
  if [ -z "${filter}" ]; then starts=25; else starts=45; fi
  for start in $(seq 1 "${starts}"); do
    start_livekit "${filter}"
    if run_once; then passed=$((passed + 1)); outcomes="${outcomes}P"; else failed=$((failed + 1)); outcomes="${outcomes}F"; fi
  done
  if [ -z "${filter}" ]; then label="every interface (as today)"; else label="node address only"; fi
  echo "DIAG EXPERIMENT ${label}: ${passed} passed, ${failed} failed of ${starts} LiveKit starts: ${outcomes}"
done
