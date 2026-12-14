# age test vectors

Test vectors for the age file format, copied unchanged from
[C2SP/CCTV](https://github.com/C2SP/CCTV/tree/main/age) at commit
`b88c4b206254ac543df240097e0f1fcc6a664821` (2026-11-01). The server's own
reader and writer of age files (`src/archive/age`) is checked against them in
`src/archive/age/vectors.rs`.

Each file is one vector: a few `key: value` lines, an empty line, then an age
file, compressed with zlib when the lines say so. The lines state what an
implementation must do with the file and the SHA-256 of the plaintext it must
yield. The CCTV README describes the format in full.

## What is here

78 of the 147 vectors: those about the header, the header MAC, the `scrypt`
recipient and the payload (`empty`, `header_*`, `hmac_*`, `scrypt*`,
`stanza_*`, `stream_*`, `version_*`).

Left out are the vectors for what the server does not implement: X25519 and
hybrid recipients (`x25519*`, `hybrid*`) and ASCII armor (`armor_*`).

Many of the vectors here are still encrypted to an X25519 key. They state
their file key, and the test opens them with it.

## The keys in these files

The `identity` lines hold X25519 private keys. They are the published test
keys of the age project and protect nothing. `.gitleaks.toml` allows them in
this directory for that reason.

## Updating

Copy the same files again from a newer commit, update the commit above, and
update the count in `vectors.rs` if files were added. `.gitattributes` keeps
git from changing line endings in them.

## License

The vectors are available under the Zero-Clause BSD license, CC0 1.0 or the
Unlicense, at your choice. Copyright (c) 2022 The age Authors.
