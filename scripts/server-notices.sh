#!/usr/bin/env bash
# Prints partycast-server's third-party notices: the license texts of every
# crate its Linux binaries link, from Cargo.lock and the crates' own license
# files (apps/server/about.toml, about.hbs). It fails when a crate has no
# license text that cargo-about recognizes and about.toml accepts. After
# fetching the crates, cargo-about runs offline, so the output depends on
# Cargo.lock alone. Line endings become LF and trailing whitespace goes,
# whatever the crates ship. `mise run notices:server <output>` writes it.
set -euo pipefail
cd "$(dirname "$0")/../apps/server"
cargo fetch --locked --quiet
out="$(mktemp)"
trap 'rm -f "${out}"' EXIT
cargo about generate --frozen --fail --output-file "${out}" about.hbs
sed -e 's/\r$//' -e 's/[[:space:]]*$//' "${out}"
