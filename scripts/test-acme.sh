#!/usr/bin/env bash
# Obtains a certificate for the server's own HTTPS listener from Pebble,
# Let's Encrypt's test CA, through the TLS-ALPN-01 challenge, then fetches
# /healthz over HTTPS with Pebble's root. Both containers share a private
# Docker network and publish no ports; only this checkout is mounted,
# read-only.
#
# Usage: scripts/test-acme.sh <static x86_64 partycast-server binary inside this checkout>
set -euo pipefail

binary="${1:?usage: scripts/test-acme.sh <static partycast-server binary>}"
root="$(git rev-parse --show-toplevel)"
cd "$root"
work=target/acme-test
rm -rf "$work"
mkdir -p "$work"
pebble_image=ghcr.io/letsencrypt/pebble:latest
docker pull -q "$pebble_image" >/dev/null
# Pebble's own HTTPS certificate is signed by this CA, which is in its image.
created="$(docker create "$pebble_image")"
docker export "$created" | tar -xO test/certs/pebble.minica.pem >"$work/pebble.minica.pem"
docker rm "$created" >/dev/null

cat >"$work/partycast.toml" <<'TOML'
origin = "https://chat.partycast.test"
server_name = "ACME test"
data_dir = "/tmp/data"
update_check = false

[tls]
# Pebble validates TLS-ALPN-01 on port 5001.
listen = "0.0.0.0:5001"
acme_directory = "https://pebble:14000/dir"
acme_ca_file = "/src/target/acme-test/pebble.minica.pem"
TOML

network="partycast-acme-$$"
cleanup() {
  docker rm -f "$network-pebble" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker network create "$network" >/dev/null
docker run -d --rm --name "$network-pebble" --network "$network" --network-alias pebble \
  --env PEBBLE_VA_NOSLEEP=1 "$pebble_image" -config test/config/pebble-config.json >/dev/null

docker run --rm --network "$network" --network-alias chat.partycast.test \
  --volume "${root}:/src:ro" ubuntu:24.04 sh -eu -c '
    apt-get update -qq >/dev/null
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates >/dev/null
    server="/src/$1"
    "$server" --config /src/target/acme-test/partycast.toml serve >/tmp/serve.log 2>&1 &
    # Pebble signs certificates with a root it generates at start.
    for _ in $(seq 60); do
      if curl -fsk https://pebble:15000/roots/0 -o /tmp/root.pem &&
        curl -fsS --cacert /tmp/root.pem --resolve chat.partycast.test:5001:127.0.0.1 \
          https://chat.partycast.test:5001/healthz -o /tmp/health 2>/dev/null; then
        echo "HTTPS answers with a certificate Pebble issued: $(cat /tmp/health)"
        "$server" --config /src/target/acme-test/partycast.toml doctor --offline --json \
          | grep -A2 "\"check\": \"certificate\""
        exit 0
      fi
      sleep 2
    done
    cat /tmp/serve.log
    echo "no certificate within two minutes" >&2
    exit 1
  ' sh "$binary"
