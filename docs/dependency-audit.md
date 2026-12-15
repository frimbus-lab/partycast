# Dependency audit and reduction plan

Scouted on 2026-12-07 at `02174126` (release 0.5.0). This document lists every
dependency PartyCast has, says what each one costs, and proposes an ordered
plan to shrink the list and bring small, security-critical pieces into the
project's own code.

Status: the advisory repairs of phase 0 and phases 1, 2 and 3 are done. The
inventory below describes the tree before them.

How the numbers were measured:

- Rust: `cargo tree --locked -e normal,build` per package, for
  `x86_64-unknown-linux-gnu` (the capture helper for
  `x86_64-pc-windows-msvc`). "Exclusive" is the number of crates that leave
  the build if that one direct dependency is dropped.
- npm: the list the desktop build writes to
  `apps/desktop/out/THIRD_PARTY_NOTICES.txt` (rebuilt for this audit), plus
  `pnpm-lock.yaml`.
- Advisories: `mise run lint:deny` and `pnpm audit`, run on the same day.
- Savings: phases 2 to 4 were applied to the manifests in a scratch copy of
  the tree and counted again with `cargo tree`, without changing or compiling
  code. Phase 1 is done, and its count is the real one.
- Not measured: release binary size and clean build time. A release build was
  not run on the VPS; phase 0 adds that measurement on GitHub runners.

## Summary

| Area                           | Direct      | Total                   | Note                                      |
| ------------------------------ | ----------- | ----------------------- | ----------------------------------------- |
| `partycast-server`, shipped    | 42 crates   | 325 crates              | 34 run a build script, 25 are proc macros |
| `partycast-server`, tests only | 7 crates    | 68 more                 | 45 of them come from `testcontainers`     |
| `partycast-identity`           | 11 crates   | 50 crates               | all inside the server's 325               |
| `partycast-protocol`           | 2 crates    | 13 crates               | `ts-rs` is linked into the server         |
| `partycast-capture` (Windows)  | 3 crates    | 18 crates               |                                           |
| `Cargo.lock`, everything       |             | 502 packages            |                                           |
| Desktop app, bundled           | 11 packages | 43 packages             | 18 come from `electron-updater`           |
| Watch page, bundled            | 2 packages  | 14 packages             | `livekit-client` and the font             |
| `pnpm-lock.yaml`, everything   | 33 packages | 543 names, 624 versions | 65 names in more than one version         |
| Tools in `mise.toml`           | 18          |                         |                                           |
| GitHub Actions                 | 11          |                         | all pinned by commit                      |
| Container images               | 7           |                         | all pinned by digest                      |

The project is already careful: versions are pinned, features are mostly
chosen by hand, there is a three-day release-age window, and nearly every
dependency has a comment that says why it is there. The plan below is
therefore short. Five findings carry most of the value:

1. **`age` costs 69 of the server's 325 crates** (21%) for one feature:
   encrypting an archive with a passphrase. It brings a translation stack
   (`fluent`, `i18n-embed`, `rust-embed`) and a second, older copy of the
   whole RustCrypto stack. 19 of the server's 28 duplicated crate names are
   there only because of it.
2. **`figment` costs 13 crates** to read one TOML file and overlay
   environment variables.
3. **`electron-updater` puts 18 npm packages into the Electron main
   process**, the process that holds private keys. Updates are checked only
   against a sha512 published in the same GitHub release.
4. **`testcontainers` adds 45 crates** (`bollard`, `tonic`, `prost`) to every
   test build, for three call sites in one file.
5. **`mise run lint:deny` failed on `main`** when this was written (two
   `serde_json` advisories published that day), and one ignore entry in
   `deny.toml` was stale.

Done in full, the plan takes the shipped server from 325 crates to 235, the
test-only tree from 68 crates to about 23, `Cargo.lock` from 502 packages to
about 335,
and the desktop bundle from 43 packages to about 22.

## Current advisories

| Finding                                                                                                                      | Where                                        | Affected?                                                                                                      | Action                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RUSTSEC-2026-0649, `serde_json` before 1.0.157: a crafted map passes as a `RawValue`                                         | all four crates                              | No: nothing deserializes a `RawValue`                                                                          | Done: `serde_json` 1.0.157 taken on 2026-12-10, ignore removed                                                                                                       |
| RUSTSEC-2026-0650, `serde_json` before 1.0.157: parsing a `Value` from hostile JSON can overflow the stack                   | all four crates                              | No: requests are parsed into typed structs. The only `Value` the server parses is an answer of its own LiveKit | Done: same update                                                                                                                                                    |
| RUSTSEC-2026-0659, `serde_json` before 1.0.156: a map with `bool` keys read straight from JSON text is undefined behaviour   | all four crates                              | No: no type has a map with `bool` keys                                                                         | Done: same update                                                                                                                                                    |
| `serde` 1.0.229 yanked on 2026-12-08: its declared minimum Rust version differed from `serde_derive`'s (serde-rs/serde#3088) | all four crates                              | No: it only misleads the resolver of an older toolchain                                                        | Done: 1.0.230 taken on 2026-12-14                                                                                                                                    |
| `pin-project-lite@0.2.18` yanked, ignored in `deny.toml`                                                                     | transitive                                   | No                                                                                                             | Done: 0.2.19 taken, ignore removed                                                                                                                                   |
| RUSTSEC-2026-0620, `curve25519-dalek` AVX-512 backend, ignored                                                               | `age` (4.1.3) and `ed25519-dalek` (5.1.0)    | No                                                                                                             | Done with phase 2: the 4.x copy left with `age`, 5.1.0 is patched, and the ignore is removed (issue #30)                                                             |
| GHSA-c6wh-w8c3-cv3g, `glob` up to 14.0.5, moderate                                                                           | `@electron/asar`, through `electron-builder` | Build time only                                                                                                | Open. The tree has `glob` 7.2.3 and the fix is in 14.0.6. An override across seven major versions would break `@electron/asar`, so this waits for `electron-builder` |
| GHSA-3924-r96c-gp9w, `minimatch` 11.0.6 to 11.0.9, low                                                                       | Stryker; our own override pinned 11.0.9      | Development only                                                                                               | Done: the override in `pnpm-workspace.yaml` now pins 11.0.10                                                                                                         |

## Inventory

Verdicts: **Keep**, **Trim** (keep it, turn features off), **Replace** (our
own code or a smaller crate), **Move** (out of the shipped build), **Watch**.

### Server (`apps/server`), shipped

| Crate                                                               | Version                        | Used for                                                                                                        | Exclusive | Verdict                                                                                                 |
| ------------------------------------------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------- |
| `age`                                                               | 0.11.5                         | Passphrase encryption of archives, 3 files                                                                      | 69        | Replaced in phase 2 by `apps/server/src/archive/age`                                                    |
| `image`                                                             | 0.25.10                        | Decode PNG, JPEG, WebP avatars; re-encode PNG                                                                   | 19        | Keep. It parses untrusted input, which is where a maintained decoder matters most                       |
| `figment`                                                           | 0.10.19                        | TOML file plus `PARTYCAST_*` overrides                                                                          | 13        | **Replaced**, phase 3                                                                                   |
| `clap`                                                              | 4.6.10                         | Command line: 15 derive types, about 55 attributes                                                              | 12        | **Trim**, phase 1                                                                                       |
| `tracing-subscriber`                                                | 0.3.23                         | Log output and `RUST_LOG` filter, 1 file                                                                        | 8         | **Trim**, phase 1                                                                                       |
| `rusqlite`                                                          | 0.43.0                         | The database (ADR 0005), 55 files                                                                               | 7         | Keep                                                                                                    |
| `argon2`                                                            | 0.6.0                          | Server password (ADR 0035)                                                                                      | 5         | Keep                                                                                                    |
| `icu_casemap`, `icu_normalizer`                                     | 2.4.0                          | Nickname matching (ADR 0021)                                                                                    | 4 each    | Keep                                                                                                    |
| `instant-acme`                                                      | 0.8.5                          | Let's Encrypt client (ADR 0026)                                                                                 | 2         | Keep                                                                                                    |
| `rpassword`                                                         | 7.5.5                          | Passphrase prompt without echo, 2 call sites                                                                    | 2         | Keep. Doing it ourselves needs `unsafe` on Windows                                                      |
| `ruzstd`                                                            | 0.9.1                          | zstd for archives, pure Rust                                                                                    | 2         | Keep; measure, see Performance                                                                          |
| `tar`                                                               | 0.4.46                         | Archive container                                                                                               | 2         | Keep                                                                                                    |
| `tempfile`                                                          | 3.27.0                         | Staging an update, and three places in `archive`: the partial archive, the database snapshot, the trial restore | 2         | Keep. Replacing it means writing our own temporary files and directories for backups                    |
| `utoipa`, `utoipa-axum`                                             | 6.0.0, 0.3.0                   | OpenAPI document from route annotations                                                                         | 2         | Keep                                                                                                    |
| `tower-http`                                                        | 0.7.1                          | CORS and request tracing, 1 file                                                                                | 1         | Keep                                                                                                    |
| `hyper-rustls`                                                      | 0.27.10                        | TLS for the outgoing HTTP client                                                                                | 1         | Keep                                                                                                    |
| `qrcodegen`                                                         | 1.8.0                          | Invitation QR code in `setup`                                                                                   | 1         | Keep. No dependencies of its own                                                                        |
| `anyhow`                                                            | 1.0.105                        | Errors, 91 files                                                                                                | 1         | Keep                                                                                                    |
| `axum`                                                              | 0.8.9                          | HTTP and WebSocket server, 55 files                                                                             | 0         | Keep. `form`, `matched-path` and `original-uri` are unused, but turning them off removes almost nothing |
| `tokio`                                                             | 1.54.1                         | Runtime                                                                                                         | 0         | Keep. Features are already chosen by hand                                                               |
| `hyper`, `hyper-util`, `http-body-util`                             | 1.13.0, 0.1.21, 0.1.5          | Outgoing HTTP: update check, LiveKit, ACME, probes                                                              | 0         | Keep. Already the small choice compared with `reqwest`                                                  |
| `rustls`, `tokio-rustls`, `rustls-pki-types`, `rustls-native-certs` | 0.23.46, 0.26.6, 1.16.0, 0.8.5 | TLS listener and client, `ring` (ADR 0015, 0026)                                                                | 0         | Keep                                                                                                    |
| `rcgen`                                                             | 0.14.10                        | Certificates for the TLS-ALPN-01 challenge and tests                                                            | 0         | Keep. `instant-acme` needs it anyway                                                                    |
| `sha2`, `hmac`, `getrandom`, `zeroize`                              | 0.11.1, 0.13.0, 0.4.3, 1.9.2   | Digests, LiveKit tokens, random bytes, wiping secrets                                                           | 0         | Keep                                                                                                    |
| `serde`, `serde_json`, `serde_path_to_error`                        | 1.0.230, 1.0.157, 0.1.20       | Wire encoding; the path in JSON errors                                                                          | 0         | Keep                                                                                                    |
| `data-encoding`                                                     | 2.11.1                         | base64 and hex, 20 files                                                                                        | 0         | Keep                                                                                                    |
| `semver`                                                            | 1.0.28                         | Comparing release versions                                                                                      | 0         | Keep                                                                                                    |
| `futures-util`                                                      | 0.3.34                         | One call, `stream::unfold`                                                                                      | 0         | Keep. `axum` and `hyper` need it anyway                                                                 |
| `tracing`                                                           | 0.1.44                         | Logging calls, 25 files                                                                                         | 0         | Keep                                                                                                    |
| `rustix`                                                            | 1.1.6                          | `statvfs` and `geteuid` without `unsafe`                                                                        | 0         | Keep                                                                                                    |

### Server, tests only

| Crate                         | Version              | Used for                                                            | Exclusive | Verdict                                                                        |
| ----------------------------- | -------------------- | ------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------ |
| `testcontainers`              | 0.28.0               | Starts LiveKit and its CLI in Docker, `tests/suite/common/media.rs` | 45        | **Replace**, phase 4                                                           |
| `proptest`, `proptest-derive` | 1.12.0, 0.9.0        | Property tests (ADR 0009)                                           | 9         | Keep                                                                           |
| `rstest`                      | 0.29.0               | Parameterized tests                                                 | 4         | Keep                                                                           |
| `tokio-tungstenite`           | 0.30.0               | WebSocket client in tests                                           | 3         | Watch. `axum` 0.8.9 uses `tungstenite` 0.29, so test builds compile two copies |
| `regex`, `crc32fast`, `tower` | 1.13.2, 1.5.6, 0.5.3 | Assertions and helpers                                              | 1 each    | Keep                                                                           |

### `crates/identity`

| Crate                                                          | Version        | Used for                          | Verdict |
| -------------------------------------------------------------- | -------------- | --------------------------------- | ------- |
| `ed25519-dalek`                                                | 3.0.0          | Signatures                        | Keep    |
| `x25519-dalek`                                                 | 3.0.0          | Sibling and recovery box keys     | Keep    |
| `hpke`                                                         | 0.15.2         | Sealed messages, RFC 9180         | Keep    |
| `chacha20poly1305`                                             | 0.11.0         | Authenticated encryption          | Keep    |
| `hkdf`, `sha2`                                                 | 0.13.0, 0.11.1 | Key derivation                    | Keep    |
| `data-encoding`, `serde`, `serde_json`, `thiserror`, `zeroize` |                | Encodings, errors, wiping secrets | Keep    |
| `proptest`, `rand_core`                                        |                | Tests and test vectors only       | Keep    |

Nothing to change here. The crate is the normative implementation of the
identity specification, and every dependency is an audited primitive.

### `crates/protocol`

| Crate                         | Version | Used for                                             | Verdict                                                                                                     |
| ----------------------------- | ------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `serde`                       | 1.0.230 | Wire types                                           | Keep                                                                                                        |
| `ts-rs`                       | 12.0.1  | Generates the TypeScript types, about 350 attributes | **Move** behind a feature, phase 1. It is linked into the server today, with `ts-rs-macros` and `termcolor` |
| `utoipa`                      | 6.0.0   | Optional, feature `openapi`                          | Keep                                                                                                        |
| `proptest`, `proptest-derive` |         | Optional, feature `arbitrary`                        | Keep                                                                                                        |

### `crates/capture-sidecar` (Windows helper)

| Crate                     | Version | Used for                           | Verdict                                 |
| ------------------------- | ------- | ---------------------------------- | --------------------------------------- |
| `windows`, `windows-core` | 0.62.2  | WASAPI process loopback (ADR 0027) | Keep. Nine API features, chosen by hand |
| `thiserror`               | 2.0.21  | Errors                             | Keep                                    |

### Desktop app, bundled into the release

| Package                        | Version | Runs in                               | Brings                                                                                                                                                                                                                                                 | Verdict                                                              |
| ------------------------------ | ------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `electron-updater`             | 6.8.12  | Main                                  | 17 more: `builder-util-runtime`, `js-yaml`, `argparse`, `fs-extra`, `graceful-fs`, `jsonfile`, `universalify`, `lodash.isequal`, `lodash.escaperegexp`, `sax`, `semver`, `debug`, `ms`, `supports-color`, `has-flag`, `lazy-val`, `tiny-typed-emitter` | **Replace**, phase 5                                                 |
| `livekit-client`               | 2.25.0  | Renderer, watch page                  | 12 more: `@livekit/protocol`, `@livekit/mutex`, `@bufbuild/protobuf`, `webrtc-adapter`, `sdp`, `sdp-transform`, `jose`, `loglevel`, `events`, `machina`, `typed-emitter`, `tslib`                                                                      | Keep (ADR 0006, 0012)                                                |
| `react`, `react-dom`           | 19.3.1  | Renderer                              | `scheduler`                                                                                                                                                                                                                                            | Keep                                                                 |
| `highlight.js`                 | 11.12.0 | Renderer worker                       |                                                                                                                                                                                                                                                        | Keep. 26 grammars are imported one by one                            |
| `lowlight`                     | 3.3.0   | Renderer worker                       | 2 small helper packages                                                                                                                                                                                                                                | **Replace**, phase 6                                                 |
| `zod`                          | 4.6.7   | Main: settings, themes, update record |                                                                                                                                                                                                                                                        | Keep. It also produces `docs/theme.schema.json`                      |
| `lucide-react`                 | 1.84.0  | Renderer, 73 icons                    |                                                                                                                                                                                                                                                        | Keep                                                                 |
| `lean-qr`                      | 2.7.4   | Renderer, pairing QR code             |                                                                                                                                                                                                                                                        | Keep                                                                 |
| `@noble/ciphers`               | 2.4.0   | Main, through `packages/identity`     |                                                                                                                                                                                                                                                        | Keep. Electron's BoringSSL has no ChaCha20-Poly1305                  |
| `@mediapipe/tasks-vision`      | 0.10.35 | Renderer worker, background blur      | 11.2 MB of WebAssembly                                                                                                                                                                                                                                 | **Watch**. Held below 1.0 on purpose (ADR 0037), so it gets no fixes |
| `@fontsource-variable/figtree` | 5.3.0   | Renderer, watch page                  | font files                                                                                                                                                                                                                                             | Keep                                                                 |

Electron 45.5.0 itself (Chromium and Node.js) is the largest dependency of
all. The only lever is to stay on a supported major, which Renovate does.

### npm, build and test only

| Package                                                   | Version        | Used for                                      | Verdict                                                                                                          |
| --------------------------------------------------------- | -------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `electron`                                                | 45.5.0         | Runtime and test host                         | Keep                                                                                                             |
| `electron-builder`                                        | 26.18.1        | Installers for Windows, macOS, Linux          | **Watch**. It causes three of the four overrides, the `node-gyp` patch and the open `glob` advisory. See phase 6 |
| `electron-vite`                                           | 6.0.0          | Builds main, preload and renderer             | Watch. It pulls three versions of the Babel packages. Plain Vite 8 could do the same three builds                |
| `vite`, `@vitejs/plugin-react`                            | 8.4.0, 6.3.0   | Bundler                                       | Keep                                                                                                             |
| `typescript`                                              | 7.0.2          | Type checking                                 | Keep                                                                                                             |
| `@biomejs/biome`                                          | 2.6.8          | Lint and format                               | Keep. One tool where ESLint and Prettier would be hundreds of packages                                           |
| `vitest`, `@vitest/coverage-v8`                           | 5.1.2          | Unit tests and coverage                       | Keep                                                                                                             |
| `fast-check`, `@fast-check/vitest`                        | 4.11.0, 0.6.0  | Property tests                                | Keep                                                                                                             |
| `@playwright/test`                                        | 1.65.1         | End-to-end tests                              | Keep                                                                                                             |
| `@testing-library/react`, `@testing-library/dom`          | 16.3.3, 10.4.2 | Component tests                               | Keep                                                                                                             |
| `jsdom`                                                   | 31.0.1         | DOM for unit tests                            | Keep                                                                                                             |
| `@stryker-mutator/core`, `@stryker-mutator/vitest-runner` | 10.1.1         | Mutation tests for two packages               | Keep. Causes the `qs` override                                                                                   |
| `ajv`                                                     | 8.20.0         | Checks factories against the OpenAPI document | Keep                                                                                                             |
| `@types/node`, `@types/react`, `@types/react-dom`         |                | Types                                         | Keep                                                                                                             |

Overrides and patches in `pnpm-workspace.yaml`: `minimatch`, `tar` and the
`node-gyp` patch (all from `electron-builder`), `qs` (Stryker) and
`lowlight>highlight.js`. Each has a comment that says when to remove it.

### Tools (`mise.toml`)

| Tool                                               | Version                | Used for                                           |
| -------------------------------------------------- | ---------------------- | -------------------------------------------------- |
| `rust`                                             | 1.100.0                | Compiler, clippy, rustfmt, llvm-tools              |
| `node`, `pnpm`                                     | 26.13.1, 12.24.0       | JavaScript runtime and package manager             |
| `livekit`                                          | 1.13.11                | Media server for local development                 |
| `cargo-deny`, `cargo-about`                        | 0.22.2, 0.9.3          | Advisories and licenses; third-party notices       |
| `gitleaks`, `zizmor`, `actionlint`                 | 8.30.1, 1.33.1, 1.7.12 | Secrets and workflow audits                        |
| `typos`, `shellcheck`, `hadolint`                  | 1.52.2, 0.11.0, 2.15.1 | Spelling, shell and Dockerfile lint                |
| `lefthook`                                         | 2.2.4                  | Optional git hooks                                 |
| `cargo-nextest`, `cargo-llvm-cov`, `cargo-mutants` | 0.9.152, 0.9.2, 27.1.0 | Test runner, coverage, mutation tests              |
| `uv`, `schemathesis`                               | 0.13.10, 4.34.4        | API contract tests; the only Python in the project |

All Keep. Every one is pinned, and none is part of a release.

### CI, images and system packages

| Kind                | Items                                                                                                                                                                                                                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub Actions      | `actions/checkout`, `actions/upload-artifact`, `actions/download-artifact`, `actions/attest-build-provenance`, `actions/attest-sbom`, `jdx/mise-action`, `Swatinem/rust-cache`, `docker/setup-buildx-action`, `docker/login-action`, `docker/build-push-action`, `anchore/sbom-action` |
| Build images        | `node:26.13.1-trixie-slim`, `rust:1.100.0-slim-trixie`, `busybox:1.37.0-musl`                                                                                                                                                                                                          |
| Release base images | `gcr.io/distroless/cc-debian13:nonroot`, `gcr.io/distroless/static-debian13:nonroot`                                                                                                                                                                                                   |
| Test images         | `livekit/livekit-server:v1.13.11`, `livekit/livekit-cli:v2.20.1`, Pebble in `scripts/test-acme.sh`                                                                                                                                                                                     |
| apt packages in CI  | `musl-tools`, `rpm`, `libarchive-tools`, `xvfb`, `fonts-noto-color-emoji`                                                                                                                                                                                                              |

All Keep. Actions are pinned by commit and audited by zizmor; images are
pinned by digest.

### Services at run time

| Service                                    | Who calls it             | Why                                                                    |
| ------------------------------------------ | ------------------------ | ---------------------------------------------------------------------- |
| LiveKit server                             | The server, as a sidecar | Media (ADR 0006). The server speaks its API without the SDK (ADR 0012) |
| `api.github.com`, GitHub Releases          | Server and desktop app   | Update checks and downloads (ADR 0014, 0015)                           |
| Let's Encrypt                              | Server, when it owns TLS | Certificates (ADR 0026)                                                |
| `stun.l.google.com`, `stun.cloudflare.com` | `doctor` and `setup`     | Finding the public address                                             |
| `api.cloudflare.com/client/v4/ips`         | Server                   | Trusted proxy ranges (ADR 0017)                                        |

## Plan

Each phase is one or more independent pull requests. Order is by value
against risk. Crate counts are for the shipped server on Linux.

### Phase 0: repair and measure

1. Done: clear the advisory table above so `mise run check` is green again.
2. Open: record a baseline on a GitHub runner: size of the stripped musl binary,
   `cargo bloat --release --crates`, and the time of a clean release build.
   Repeat it after phases 1 to 3. Without this, the performance half of this
   plan stays an estimate.

### Phase 1: turn off what is not used (13 crates, done)

| Change                                                                                                                     | Removes                                                                                          | What changes for a host                                                                                                                                       |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clap`: `default-features = false`, keep `std`, `derive`, `env`, `help`, `usage`, `error-context`                          | `anstream`, `anstyle-parse`, `anstyle-query`, `colorchoice`, `is_terminal_polyfill`, `utf8parse` | Help text loses its colours and "did you mean" hints                                                                                                          |
| `tracing-subscriber`: drop `env-filter` and `ansi`; parse `RUST_LOG` with `filter::Targets` (`apps/server/src/logging.rs`) | `matchers`, `regex-automata`, `regex-syntax`, `nu-ansi-term`                                     | `RUST_LOG=debug` and `RUST_LOG=partycast_server=debug` still work. Filters on span names and field values stop working, and log lines lose their colour codes |
| `partycast-protocol`: put `ts-rs` behind a feature that only `protocol:generate` turns on                                  | `ts-rs`, `ts-rs-macros`, `termcolor`                                                             | Nothing                                                                                                                                                       |

`tracing-log` stays: it carries the records of crates that log through `log`
(`tungstenite` today) into the server's log.

The `regex` crates are among the slowest to compile in the tree, so the
logging change should show in the build-time measurement.

### Phase 2: replace `age` with our own reader and writer (69 crates, done)

The archive is a zstd frame inside an age file encrypted with a passphrase
(ADR 0010). PartyCast uses one recipient type (scrypt) and no other age
feature. That subset of the age v1 format is small and frozen:

- a text header with one `scrypt` stanza: salt, work factor, wrapped file key;
- an HMAC-SHA-256 over the header, keyed through HKDF;
- the payload in 64 KiB chunks of ChaCha20-Poly1305, with a counter nonce and
  a last-chunk flag.

Everything it needs is already in the tree for `crates/identity`
(`chacha20poly1305`, `hkdf`, `hmac`, `sha2`, `data-encoding`), apart from
`scrypt`, which moves from 0.11 to 0.12 and so joins the current RustCrypto
generation with `pbkdf2` and `salsa20`. About 300 lines, in the same style
as the identity crate: `unsafe` forbidden, secrets zeroized.

What this buys:

- After phase 1, 312 crates become 243, and duplicated crate names fall
  from 28 to 9.
- The `fluent` and `i18n-embed` translation stack, `rust-embed`, `nom`,
  `parking_lot` and five proc-macro crates leave the server.
- The `curve25519-dalek` 4.x copy leaves, which is half of the
  RUSTSEC-2026-0620 ignore.

How to keep it safe:

- The format does not change, so ADR 0010's promise that archives stay
  readable with standard tools holds, and no ADR is superseded.
- Check against the C2SP age test vectors, committed under
  `docs/spec/test-vectors`.
- Add the `age` command-line tool to `mise.toml` and test both directions in
  CI: our archive opened by `age`, and an `age` file opened by us.
- Keep the existing behaviour for work factors the host refuses
  (`ExcessiveWork` in `archive/seal.rs`), and add property tests for
  truncated and reordered chunks.

As built (`apps/server/src/archive/age`), with these differences from the
plan above:

- It is about 700 lines with their comments, not 300: the header parser
  reads any valid age header, so that a file for another kind of recipient
  is told apart from a file that is not age.
- 78 of the 147 C2SP vectors are in `apps/server/tests/vectors/age`: all but
  those for X25519, hybrid recipients and ASCII armor. The writer is checked
  too: it reproduces the reference `scrypt` vector byte for byte.
- The archive tests read and write their archives with the `age` tool
  (`mise.toml`), so every one of them checks both directions.
- An archive may ask for a work factor up to 22, the `age` tool's own
  bound. The `age` crate measured the host instead and accepted about 16
  seconds of work, so its bound changed from host to host.
- The server went from 312 crates to 243 and `Cargo.lock` from 502 packages
  to 439. `deny.toml` bans the `age` crate and has no advisory ignore left.

Not recommended as the end state: upgrading to `age` 0.13.0 (aged on
2026-12-04). It does move to the current RustCrypto generation, which removes
most duplicates, but it adds `ml-kem`, `p256` and `sha3` and keeps the
translation stack. It is a reasonable stopgap if this phase is postponed.

### Phase 3: replace `figment` (8 crates): done

Configuration is one TOML file overridden by `PARTYCAST_*` variables, with
`__` for nesting. Replace `figment` with the `toml` crate (parse only) and
about 80 lines that overlay the environment onto the parsed table.

- Removes `figment`, `pear`, `pear_codegen`, `proc-macro2-diagnostics`,
  `uncased`, `inlinable_string`, `yansi`, `toml_edit` and `toml_write`, and
  adds `toml_parser`. `toml` moves from 0.8 to 1.2 with only `std`, `serde`
  and `parse`.
- 16 references outside tests, in `config.rs`, `doctor/secrets.rs` and
  `setup`.
- Tests use `figment::Jail` to change the process environment. Have the
  loader take the environment as an argument instead. Tests then pass a map,
  and no test touches global state, which removes a source of flaky tests.
- Error messages for a wrong key or value must stay as clear as they are;
  compare them before and after.

As built:

- `apps/server/src/config/sources.rs` reads the file with `toml` 1.2.3 and
  overlays the variables; `config/value.rs` reads a variable's text.
- A variable's text means what it meant to `figment`: `true`, `3`,
  `[invite, request]` and `{keep = 3}` are a boolean, a number, a list and a
  table, and anything else is text. Before `figment` was removed, both
  readers were run on 800,000 generated texts and agreed on each. One
  difference is known: a whole number above 2^63 is now text.
- With phase 2, the server is at 235 crates and `Cargo.lock` at 423
  packages, both measured. This phase took 8 crates and 16 packages: five of
  the packages are `parking_lot` and what it needs, which only `age` and
  `figment` used.
- An error names the key and then the file or the variable that set it:
  `update_check (set by PARTYCAST_UPDATE_CHECK): invalid type: string
  "maybe", expected a boolean`.
- A file that is not TOML is reported by line and column, and the line is
  no longer quoted: it may hold a secret, and `doctor` cannot remove a secret
  from its report when the file does not parse.
- `cargo-deny` bans `figment`.

### Phase 4: replace `testcontainers` (45 test-only crates)

`tests/suite/common/media.rs` starts two pinned images. A wrapper of about 100
lines around the `docker` command line does the same: run, read the mapped
port, wait for readiness, remove on drop. This takes `bollard`, `tonic`,
`prost`, `hyper-named-pipe` and the rest out of every test build: with the
earlier phases, the test-only tree falls from 68 crates to about 23. The images
stay pinned by digest in the same file.

A second step, optional: `mise.toml` already installs the same LiveKit
release as a binary, so the server half could run without Docker at all.

### Phase 5: our own update feed in the desktop app (18 of 43 packages)

`electron-updater` is already behind an adapter
(`main/updates/electron-updater.ts`), and the controller, policy and windows
are PartyCast's own. What the library still does is: read `latest*.yml` from
the GitHub release, download the file, check its sha512, and start the NSIS
installer or replace the AppImage.

Replacing it removes 18 packages from the process that holds private keys,
including a YAML parser, an XML parser and `fs-extra`. It also allows the one
real security improvement on offer in this whole audit: **sign the release
manifest with a project Ed25519 key and verify it in the app**. Today the
installers are unsigned, and the sha512 comes from the same GitHub release as
the file, so whoever can change the release can change both.

This is the riskiest phase:

- ADR 0014 names `electron-updater`, so it needs a new ADR that supersedes
  that part.
- A broken updater strands every installed copy. Ship it behind the existing
  adapter interface, keep the old adapter for one release, and test an
  update from the previous release on each platform.
- It is Windows-sensitive (process start, file locking, the installer), so
  it goes through a draft pull request and the Windows jobs first.

### Phase 6: small items

- **`lowlight`**: produce the token tree from `highlight.js` directly. Removes
  `lowlight` and its two helper packages, and the `lowlight>highlight.js`
  override with them.
- **`electron-builder`**: the app ships no `node_modules` and no native
  module, so `@electron/rebuild`, `node-gyp` and
  `electron-builder-squirrel-windows` are never used. Try removing them with
  pnpm overrides (`"-"`). If the build still passes, the `tar` override, the
  `node-gyp` patch and `allowBuilds` go too. If not, keep waiting for
  upstream.
- **`electron-vite`**: optional. Three plain Vite 8 builds would drop the
  Babel packages from the development tree.
- **`@mediapipe/tasks-vision`**: no action now. It is frozen below 1.0, so
  write down what would trigger a replacement: an advisory against 0.10.x, or
  a Chromium change that breaks it.

### Guardrails, so the list does not grow back

- **A crate budget.** A script like `lint:size`: count the server's shipped
  crates and fail when the number rises above the committed one. Raising the
  number is then a visible line in a pull request.
- **A bundle allowlist.** The desktop build already lists the packages it
  bundles. Compare that list with a committed one, so a new package in the
  main process cannot arrive unnoticed through a transitive update.
- **`cargo-deny`.** Set `multiple-versions = "deny"` with a `skip` list for
  the nine duplicated names that remain, and ban `testcontainers` once phase 4
  removes it, so that it cannot return transitively. `age` and `figment` are
  banned already.
- **`AGENTS.md`.** Add one rule under Dependencies: a new direct dependency
  states in its comment what it costs in transitive crates or packages.

## What should stay a dependency

Bringing code into the project is only an improvement when the code is
small, stable and easy to test against a specification. These are not:

- **Cryptographic primitives and TLS**: `ring`, `rustls`, the dalek crates,
  RustCrypto, `argon2`, `@noble/ciphers`. Audited, and constant-time code is
  not something to rewrite.
- **Parsers of hostile input**: `image` and its decoders, `rusqlite` with
  SQLite, `highlight.js`, `serde_json`.
- **Unicode**: ICU4X (ADR 0021). The data tables change every year.
- **Protocols with many parties**: `instant-acme`, `livekit-client`,
  `hyper`, `axum`, `tokio`.
- **Platforms**: Electron, React, `windows`.

## Performance

No dependency was found to be a clear performance problem. Three things are
worth measuring:

- **`ruzstd`** compresses only at its fastest level, and its decoder is
  slower than libzstd. It bounds how fast `backup` and `restore` run on a
  large data directory. Measure a backup of a few gigabytes. The alternative,
  the `zstd` crate, links C code, so it should need a number to justify it.
- **Server build and binary**: phases 1 to 3 remove 90 crates,
  including `regex-automata`, two proc-macro stacks and one full copy of the
  crypto crates. Phase 0's baseline shows what that is worth.
- **Desktop renderer**: the main chunk is 1.04 MB and loads `livekit-client`
  before anyone joins voice. Loading it on first join is a code change, not a
  dependency change, but it is the largest start-up cost visible in the
  build output.

## Suggested order

| Step | Phase      | Size                                            | Result                                                                       |
| ---- | ---------- | ----------------------------------------------- | ---------------------------------------------------------------------------- |
| 1    | 0          | Advisories done; baseline open                  | Check job green; baseline recorded                                           |
| 2    | 1          | Done, in one pull request                       | 325 to 312 crates                                                            |
| 3    | 2          | Done, in one pull request                       | 312 to 243 crates; 9 duplicated names left                                   |
| 4    | 3          | Done, in one pull request                       | 243 to 235 crates                                                            |
| 5    | 4          | One pull request                                | Test-only tree 68 to about 23 crates; `Cargo.lock` 502 to about 335 packages |
| 6    | Guardrails | One pull request                                | Budgets enforced in `check`                                                  |
| 7    | 5          | ADR, then two pull requests across two releases | Desktop bundle 43 to 25 packages; signed updates                             |
| 8    | 6          | As time allows                                  | Bundle to about 22; fewer overrides                                          |
