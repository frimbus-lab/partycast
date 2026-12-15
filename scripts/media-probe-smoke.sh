#!/usr/bin/env bash
# The media probe's end-to-end run in CI (apps/client/probe): starts
# `livekit-server --dev` on this machine, shares a generated pattern at a small
# size, watches it from a second probe, and fails unless the watcher decoded at
# least one frame. It asserts no frame rate: runners have no graphics card and
# share their processors. Reports and logs land in the directory given second.
#
# Usage: scripts/media-probe-smoke.sh <probe binary> <output directory>
set -euo pipefail

probe=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
output=$2
mkdir -p "${output}"
cd "${output}"

livekit-server --dev --bind 127.0.0.1 >livekit.log 2>&1 &
server=$!
trap 'kill "${server}" 2>/dev/null || true' EXIT

for _ in $(seq 60); do
  if curl --silent --fail --output /dev/null http://127.0.0.1:7880; then
    break
  fi
  sleep 1
done
curl --silent --fail --output /dev/null http://127.0.0.1:7880

# The share outlasts the watch, so the watcher has a share for its whole run
# however long either takes to join.
"${probe}" share --source pattern --seconds 45 --width 640 --height 360 --fps 30 \
  --room smoke >share.jsonl &
share=$!
"${probe}" watch --seconds 25 --room smoke --require-frames >watch.jsonl
wait "${share}"
