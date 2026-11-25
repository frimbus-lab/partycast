#!/usr/bin/env bash
# Starts a release build of partycast-server on a throwaway data directory,
# drives join, chat and reconnect against it with the protocol client, then
# checks its idle memory. Linux only: memory is read from /proc.
set -euo pipefail
# shellcheck source=scripts/lib/release-server.sh
source "$(dirname "$0")/lib/release-server.sh"

max_rss_kib=$((50 * 1024))
export PARTYCAST_SERVER_NAME="Smoke test"
start_release_server "${PARTYCAST_SMOKE_PORT:-$(free_port)}"

link="$("${server}" invite create --role owner)"
"${client}" "${link}" || { cat "${log}"; exit 1; }

sleep 2
rss_kib="$(awk '/^VmRSS:/ { print $2 }' "/proc/${pid}/status")"
echo "idle memory after the session: $((rss_kib / 1024)) MiB (limit $((max_rss_kib / 1024)) MiB)"
if [ "${rss_kib}" -gt "${max_rss_kib}" ]; then
  echo "partycast-server uses more memory than the Phase 1 target" >&2
  exit 1
fi
