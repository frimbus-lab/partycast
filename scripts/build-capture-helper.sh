#!/usr/bin/env bash
# Builds the Windows capture helper (ADR 0027) for one installer architecture and puts
# it where apps/desktop/electron-builder.yml takes it from, with its crates' license
# texts: apps/desktop/sidecar/win-<arch>/. Run on Windows before packaging, as the
# release and desktop-build workflows do; Git Bash runs it there.
#
# Usage: scripts/build-capture-helper.sh <x64|arm64>
set -euo pipefail
cd "$(dirname "$0")/.."

case "${1:-}" in
  x64) target=x86_64-pc-windows-msvc ;;
  arm64) target=aarch64-pc-windows-msvc ;;
  *)
    echo "usage: scripts/build-capture-helper.sh <x64|arm64>" >&2
    exit 2
    ;;
esac

rustup target add "${target}"
cargo build --locked --release -p partycast-capture --target "${target}"
out="apps/desktop/sidecar/win-$1"
mkdir -p "${out}"
cp "target/${target}/release/partycast-capture.exe" "${out}/"
scripts/capture-notices.sh > "${out}/THIRD_PARTY_NOTICES-capture.txt"
echo "Built ${out}/partycast-capture.exe"
