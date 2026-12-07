#!/usr/bin/env bash
# Builds the partycast-server container image (deploy/docker/Dockerfile) and
# checks it as an operator runs it: hardened, on a free loopback port with a
# throwaway volume. The protocol client completes join, chat and reconnect
# against it; then the script checks the image's HEALTHCHECK, the user, the
# data directory's owner and modes, a clean stop with a realtime connection
# open, an upgrade (a new container on the same volume) that keeps the server
# key, backups, export and import (into a fresh volume, keeping the
# fingerprint), that it serves the watch page (scripts/check-watch-page.sh),
# that `update-check` can load the image's CA certificates,
# that the image carries its license files, and the image size. Every
# container, volume and image it creates is named
# partycast-oss-test-image-<pid>[-restored] and removed on exit. With
# PARTYCAST_IMAGE set, it checks that image instead of building one, and
# leaves it in place. Update checks are off, and `update-check` runs without
# a network: the test must not depend on reaching GitHub. Linux, with Docker.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/release-server.sh
source scripts/lib/release-server.sh

name="partycast-oss-test-image-$$"
image="${PARTYCAST_IMAGE:-${name}}"
uid=65532
max_image_mib=64
# Obviously not a real secret; it encrypts the test's throwaway archives.
passphrase="throwaway-image-test-passphrase"
# Docker's grace period before SIGKILL; the server needs at most 3 seconds.
stop_seconds=10
work="$(mktemp -d)"

cleanup() {
  docker rm -f "${name}" >/dev/null 2>&1 || true
  docker volume rm "${name}" "${name}-restored" >/dev/null 2>&1 || true
  if [ -z "${PARTYCAST_IMAGE:-}" ]; then
    docker image rm "${name}" >/dev/null 2>&1 || true
  fi
  rm -rf "${work}"
}
trap cleanup EXIT

fail() {
  echo "test-image: $*" >&2
  docker logs "${name}" >&2 2>&1 || true
  exit 1
}

# Runs a one-off command in a new hardened container, as an operator runs
# import: `$1` is the volume for /data, the rest the command and arguments.
run_once() {
  local volume="$1"
  shift
  docker run --rm -i -v "${volume}:/data" \
    --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
    -e PARTYCAST_ORIGIN="${origin}" -e PARTYCAST_SERVER_NAME="Image test" \
    -e PARTYCAST_UPDATE_CHECK=false \
    -e PARTYCAST_BACKUP_PASSPHRASE="${passphrase}" "${image}" "$@"
}

# Starts a container of the image on the volume, as an operator would.
run_container() {
  docker run -d --name "${name}" -p "127.0.0.1:${port}:8480" -v "${name}:/data" \
    --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
    -e PARTYCAST_ORIGIN="${origin}" -e PARTYCAST_SERVER_NAME="Image test" \
    -e PARTYCAST_UPDATE_CHECK=false "${image}" >/dev/null
}

# Waits until Docker reports the image's HEALTHCHECK healthy, failing at once
# if the container exits; then checks /healthz from the host too.
wait_until_healthy() {
  local health
  for _ in $(seq 1 100); do
    health="$(docker inspect -f '{{.State.Status}} {{.State.Health.Status}}' "${name}")"
    case "${health}" in
    "running healthy") curl -fsS "${origin}/healthz" >/dev/null && return 0 ;;
    running*) sleep 0.2 ;;
    *) fail "the container is ${health} instead of starting" ;;
    esac
  done
  fail "the container did not become healthy within 20 seconds"
}

# Opens a realtime connection on file descriptor 3, signs in with session
# token `$1` and waits for `ready`. What the server sends goes to
# work/realtime. A client frame must be masked; a zero mask leaves it as is.
open_realtime() {
  local hello="{\"type\":\"hello\",\"token\":\"$1\"}"
  exec 3<>"/dev/tcp/127.0.0.1/${port}"
  cat <&3 >"${work}/realtime" &
  # The key is RFC 6455's sample nonce, base64 of "the sample nonce", not a secret.
  printf '%s\r\n' 'GET /api/v1/realtime HTTP/1.1' "Host: localhost:${port}" 'Upgrade: websocket' \
    'Connection: Upgrade' 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' 'Sec-WebSocket-Version: 13' '' >&3 # gitleaks:allow
  # A text frame with a 16-bit length, the mask bit and a zero mask, then the text.
  printf '%b%s' "$(printf '\\x81\\xfe\\x%02x\\x%02x\\x00\\x00\\x00\\x00' \
    $((${#hello} >> 8)) $((${#hello} & 255)))" "${hello}" >&3
  for _ in $(seq 1 50); do
    grep -qa '"type":"ready"' "${work}/realtime" && return 0
    sleep 0.1
  done
  fail "the realtime connection did not become ready"
}

# Stops the container with the realtime connection open: the server sends a
# close frame (opcode 0x88) and exits 0 within its shutdown window, before
# Docker resorts to SIGKILL.
stop_with_realtime_open() {
  local started="${SECONDS}"
  docker stop -t "${stop_seconds}" "${name}" >/dev/null
  exec 3>&-
  wait
  [ "$(docker inspect -f '{{.State.ExitCode}}' "${name}")" = 0 ] ||
    fail "the server did not stop cleanly on SIGTERM"
  [ $((SECONDS - started)) -lt "${stop_seconds}" ] || fail "the server outlived its shutdown window"
  LC_ALL=C grep -qa $'\x88' "${work}/realtime" || fail "the realtime connection got no close frame"
  echo "stopped cleanly in $((SECONDS - started)) s with a realtime connection open"
}

# GNU tar lists mode, owner/group, size, date, time and path. Every entry
# belongs to the server's user and only the user can read or write it.
check_data_dir() {
  local listing
  listing="$(docker cp "${name}:/data" - | tar -tvf - --numeric-owner)"
  echo "${listing}"
  echo "${listing}" | awk -v owner="${uid}/${uid}" '$2 != owner || substr($1, 5) != "------" { exit 1 }' ||
    fail "a /data entry has another owner, or is open to group or others"
  for path in data/keys/server.key data/partycast.db; do
    echo "${listing}" | awk '{ print $6 }' | grep -qx -- "${path}" || fail "${path} is missing"
  done
}

if [ -z "${PARTYCAST_IMAGE:-}" ]; then
  docker build -f deploy/docker/Dockerfile -t "${name}" .
fi
build_protocol_client

port="$(free_port)"
origin="http://localhost:${port}"
docker volume create "${name}" >/dev/null
run_container
wait_until_healthy

# Out of the box the image is chat only: no media in discovery, no signaling.
curl -fsS "${origin}/.well-known/partycast" | grep -q '"media"' &&
  fail "the image offers media without being configured for it"
[ "$(curl -s -o /dev/null -w '%{http_code}' "${origin}/rtc/validate")" = 404 ] ||
  fail "the image proxies LiveKit signaling without media"

link="$(docker exec "${name}" partycast-server invite create --role owner)"
"${client}" "${link}" || fail "the protocol client failed"

# The image serves the real watch page, never the placeholder of a build without it.
scripts/check-watch-page.sh "${origin}" || fail "the image does not carry the watch page"

[ "$(docker image inspect -f '{{.Config.User}}' "${image}")" = "${uid}:${uid}" ] ||
  fail "the image does not run as ${uid}:${uid}"
uids="$(docker top "${name}" -o pid,uid | awk 'NR > 1 { print $2 }' | sort -u)"
[ "${uids}" = "${uid}" ] || fail "the container's processes run as ${uids:-nobody}, not ${uid}"
check_data_dir

fingerprint="$(docker exec "${name}" partycast-server fingerprint)"
open_realtime "$("${client}" --print-token "$(docker exec "${name}" partycast-server invite create)")"
stop_with_realtime_open

# An upgrade replaces the container and keeps the volume, and with it the key.
docker rm "${name}" >/dev/null
run_container
wait_until_healthy
[ "$(docker exec "${name}" partycast-server fingerprint)" = "${fingerprint}" ] ||
  fail "the server fingerprint changed when the container was replaced"

# A backup and an export from the running server, then an import of the
# export into a fresh volume, which must have the same fingerprint. An import
# into the running server's volume is refused.
check_backup_and_move() {
  docker exec -e PARTYCAST_BACKUP_PASSPHRASE="${passphrase}" "${name}" partycast-server backup
  check_data_dir >"${work}/listing"
  grep -Eq 'data/backups/partycast-[0-9]{8}T[0-9]{6}Z\.tar\.zst\.age$' "${work}/listing" ||
    fail "the backup is missing from /data/backups"
  (umask 077 && docker exec -e PARTYCAST_BACKUP_PASSPHRASE="${passphrase}" "${name}" \
    partycast-server export - >"${work}/move.tar.zst.age") || fail "the export failed"
  if run_once "${name}" import - --replace <"${work}/move.tar.zst.age" 2>"${work}/refused"; then
    fail "an import into the running server's volume was not refused"
  fi
  grep -q "stop the server" "${work}/refused" || fail "the refused import did not say why"
  docker volume create "${name}-restored" >/dev/null
  run_once "${name}-restored" import - <"${work}/move.tar.zst.age" || fail "the import failed"
  [ "$(run_once "${name}-restored" fingerprint)" = "${fingerprint}" ] ||
    fail "the imported server has a different fingerprint"
  echo "export and import into a fresh volume kept fingerprint ${fingerprint}"
}

check_backup_and_move

# Without a network, an update check must fail for want of one: an image
# without CA certificates would fail earlier, loading them.
check_update_check_offline() {
  if docker run --rm --network none "${image}" update-check >"${work}/offline" 2>&1; then
    fail "update-check succeeded without a network"
  fi
  if ! grep -q "cannot reach" "${work}/offline"; then
    cat "${work}/offline" >&2
    fail "update-check failed before reaching for the network"
  fi
  echo "update-check loads the CA certificates and fails only for want of a network"
}

check_update_check_offline

# The license files; a release image (PARTYCAST_IMAGE) also carries the
# third-party notices, which list the crates the server links.
check_licenses() {
  local doc=/usr/share/doc/partycast-server file
  for file in LICENSE NOTICE; do
    docker cp "${name}:${doc}/${file}" - | tar -xOf - | cmp -s - "${file}" ||
      fail "${doc}/${file} differs from the checkout's"
  done
  if [ -n "${PARTYCAST_IMAGE:-}" ]; then
    # Read whole first: `grep -q` stops early, and pipefail would fail the copy.
    docker cp "${name}:${doc}/THIRD_PARTY_NOTICES.txt" - | tar -xOf - >"${work}/notices" ||
      fail "${doc}/THIRD_PARTY_NOTICES.txt is missing"
    grep -qx -- "- axum [0-9.]*" "${work}/notices" ||
      fail "${doc}/THIRD_PARTY_NOTICES.txt does not list the server's crates"
  fi
  echo "the image carries its license files"
}

check_licenses

size_mib=$(($(docker image inspect -f '{{.Size}}' "${image}") / 1024 / 1024))
echo "image size: ${size_mib} MiB (limit ${max_image_mib} MiB)"
[ "${size_mib}" -le "${max_image_mib}" ] || fail "the image is larger than ${max_image_mib} MiB"
echo "test-image: all checks passed"
