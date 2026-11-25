#!/usr/bin/env bash
# Starts a release build of partycast-server on a throwaway data directory,
# drives join, chat and reconnect against it with the protocol client, then
# checks its idle memory. Linux only: memory is read from /proc.
set -euo pipefail

max_rss_kib=$((50 * 1024))
port="${PARTYCAST_SMOKE_PORT:-18480}"
origin="http://localhost:${port}"

cargo build --locked --release -p partycast-server --bin partycast-server --example protocol_client
server=target/release/partycast-server
client=target/release/examples/protocol_client

work="$(mktemp -d)"
log="${work}/server.log"
pid=""
cleanup() {
  if [ -n "${pid}" ]; then
    kill "${pid}" 2>/dev/null || true
    wait "${pid}" 2>/dev/null || true
  fi
  rm -rf "${work}"
}
trap cleanup EXIT

export PARTYCAST_LISTEN="127.0.0.1:${port}"
export PARTYCAST_ORIGIN="${origin}"
export PARTYCAST_DATA_DIR="${work}/data"
export PARTYCAST_SERVER_NAME="Smoke test"

"${server}" serve >"${log}" 2>&1 &
pid=$!
for _ in $(seq 1 50); do
  if curl -fsS "${origin}/healthz" >/dev/null 2>&1; then break; fi
  sleep 0.1
done
curl -fsS "${origin}/healthz" >/dev/null || { cat "${log}"; exit 1; }

link="$("${server}" invite create --role owner)"
"${client}" "${link}" || { cat "${log}"; exit 1; }

sleep 2
rss_kib="$(awk '/^VmRSS:/ { print $2 }' "/proc/${pid}/status")"
echo "idle memory after the session: $((rss_kib / 1024)) MiB (limit $((max_rss_kib / 1024)) MiB)"
if [ "${rss_kib}" -gt "${max_rss_kib}" ]; then
  echo "partycast-server uses more memory than the Phase 1 target" >&2
  exit 1
fi
