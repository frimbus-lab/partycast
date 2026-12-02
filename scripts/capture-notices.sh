#!/usr/bin/env bash
# Prints the capture helper's third-party notices: the license texts of every crate
# partycast-capture links on Windows, where it ships (ADR 0027), from Cargo.lock and
# the crates' own license files (crates/capture-sidecar/about.toml and about.hbs). It
# fails when a crate has no license text that cargo-about recognizes and about.toml
# accepts. Line endings become LF and trailing whitespace goes.
# `mise run notices:capture <output>` writes it.
set -euo pipefail
cd "$(dirname "$0")/../crates/capture-sidecar"
cargo fetch --locked --quiet
out="$(mktemp)"
trap 'rm -f "${out}"' EXIT
cargo about generate --frozen --fail --output-file "${out}" about.hbs
sed -e 's/\r$//' -e 's/[[:space:]]*$//' "${out}"
