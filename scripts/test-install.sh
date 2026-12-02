#!/usr/bin/env bash
# Tests install.sh and `partycast-server setup` in disposable containers:
# Ubuntu 24.04, Debian 12 and Fedora, each run with --rm, no published ports,
# no host networking or privileges, and only this checkout mounted, read-only.
# The containers download LiveKit from GitHub, so they need outbound HTTPS.
#
# Usage: scripts/test-install.sh <static x86_64 partycast-server binary>
#   e.g. cargo build --release --target x86_64-unknown-linux-musl -p partycast-server
#        scripts/test-install.sh target/x86_64-unknown-linux-musl/release/partycast-server
# The binary must be inside this checkout. It stands in for a release: the
# script writes it with its checksums file under target/install-test, which
# install.sh reads through INSTALLER_RELEASES=file://….
set -euo pipefail

binary="${1:?usage: scripts/test-install.sh <static partycast-server binary>}"
root="$(git rev-parse --show-toplevel)"
cd "$root"
version="$("$binary" --version | awk '{ print $2 }')"
release="target/install-test/v${version}"
rm -rf target/install-test
mkdir -p "$release"
cp "$binary" "$release/partycast-server-${version}-linux-x86_64"
(cd "$release" && sha256sum "partycast-server-${version}-linux-x86_64" >"partycast-server-${version}.sha256")

failed=0
for image in ubuntu:24.04 debian:12 fedora:42; do
  echo "=== ${image}"
  if docker run --rm --network bridge \
    --volume "${root}:/src:ro" \
    --env INSTALLER_RELEASES=file:///src/target/install-test \
    --env RELEASE_VERSION="$version" \
    "$image" sh /src/deploy/install/tests/in-container.sh; then
    echo "=== ${image}: passed"
  else
    echo "=== ${image}: FAILED"
    failed=1
  fi
done
exit "$failed"
