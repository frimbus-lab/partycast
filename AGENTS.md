# PartyCast Agent Instructions

PartyCast is a self-hostable, open-source group voice, chat and game-streaming
app: a Rust server (`apps/server`) plus an Electron client. One server is one
community. Read [`docs/architecture.md`](docs/architecture.md) for the rules,
[`docs/roadmap.md`](docs/roadmap.md) for what comes next, and
[`docs/adr`](docs/adr) for decisions already made. To write or change a theme, read
[`docs/themes.md`](docs/themes.md).

## Working here

- Run commands through `mise` (`mise tasks` lists them). `mise run check` is
  CI's Check job; it must pass before you hand work back.
- Push code only after `mise run ci:local` passes on the commits you push. It
  runs every Linux CI job those commits select (`scripts/ci-changes.sh`), in
  CI's order, and ends with a per-job summary; resume after a fix with
  `mise run ci:local -- --from <job>`. A docs-only push is the one exception.
  Windows jobs cannot run locally: push a Windows-sensitive change (paths,
  processes, file locking, the installer) as a draft pull request first and
  wait for its Windows jobs.
- An end-to-end test that fails only sometimes is a flake to fix, not to
  rerun: `mise run e2e:stress -- <spec file>` repeats it under CPU contention.
  The nightly flake hunt files each flaky test as a `flaky` issue.
- `mise run lint` runs every linter, including `lint:security` (cargo-deny,
  gitleaks, actionlint, zizmor). Fix findings in code; suppress only a genuine
  false positive (`deny.toml`, `_typos.toml`, `.gitleaksignore` or an inline
  `gitleaks:allow`, a Biome ignore comment), with a comment that says why.
- Tests follow [ADR 0009](docs/adr/0009-testing-strategy.md). TypeScript test
  data comes from the factories in `packages/testing` (`build`, `buildList`,
  `arbitrary`; `wire.*` for values beyond the generated types), never
  hand-written wire fixtures; override only the fields a test is about.
  `mise run coverage:js` enforces coverage thresholds, and `mise run mutants:js`
  runs mutation testing.
- Rust tests use factories, not fixed fixtures: `server.new_member()`,
  `new_channel` and `new_message` in `apps/server/tests/common` create real
  data through the API, and a test sets only the fields it depends on. Check
  rules from `docs/spec` with `proptest` properties. `mise run coverage:rust`
  enforces the coverage floor; `mise run test:api` (Schemathesis) and
  `mise run mutants:rust` (cargo-mutants, Linux only) run outside `check`,
  so run them when you change endpoints or core logic.

## The Rust client preview

`apps/client` is PartyCast Client Rust, a developer preview on GPUI
([ADR 0039](docs/adr/0039-a-rust-client-as-a-developer-preview.md)). The Electron
client in `apps/desktop` stays the released client.

- It is a Cargo workspace of its own, with its own `Cargo.lock` and `deny.toml`.
  Run cargo from `apps/client`, or use `mise run client:check` (lint, dependency
  policy, release age, tests); `mise run check` does not cover it. Building it on
  Linux needs the packages in `.github/workflows/client-preview.yml`.
- `apps/client/crates/core` never names GPUI. Views name theme roles, never
  colours.
- Every control has a stable id, a role and a name, is reachable with Tab and
  works with Enter or Space; its test uses the keyboard.
- GPUI is pre-1.0 and newer than most models' knowledge: read its documentation
  and examples for the pinned version before writing against it.

## Sources of truth

- **Wire types:** `crates/protocol` is authoritative. After changing it, run
  `mise run protocol:generate` and commit `packages/protocol/src/generated`
  alongside it; those files are generated output.
- **Identity:** `docs/spec/identity.md` is normative. A change to derivation,
  encodings or message formats updates the spec, both reference
  implementations (`crates/identity`, `packages/identity`) and the regenerated
  `docs/spec/test-vectors/identity-v1.json` in one change. Treat a vector diff
  as a protocol break that needs a new spec version.
- **Decisions:** contradicting an accepted ADR requires a new ADR that
  supersedes it, in the same pull request.

## Dependencies

Track the latest stable releases, subject to a three-day release-age window
(`minimumReleaseAge` in `pnpm-workspace.yaml`, mirrored by Renovate). When a
release is too new, pin the newest version that has aged, rather than adding an
exclusion. npm versions live in the pnpm catalog; Rust versions live in the
workspace `Cargo.toml`. Cargo has no release-age setting, so `mise run
lint:age` (part of `check`) fails when `Cargo.lock` gains a crate release
younger than the window; this includes transitive dependencies, so pin them
back with `cargo update -p <crate> --precise <version>`.
Tool versions are pinned in `mise.toml` under the same window. A crate whose
license `deny.toml` does not allow needs a maintainer's review before it lands;
`apps/server/about.toml` mirrors that list for the server's third-party
notices. A bundled npm package without a license file fails the desktop build
until `apps/desktop/licenses/<package>` holds its texts (RELEASING.md).

## Code review standards

After any implementation, review it for:

- Functions longer than 30 lines; clippy enforces this for Rust
  (`clippy.toml`).
- Source files longer than 400 lines; `mise run lint:size` enforces this for
  Rust and TypeScript, generated protocol types excepted.
- Logic duplicated more than twice; extract it.
- `any` in TypeScript; use real types.
- Components with more than 3 props that belong in one object.
- Async operations without error handling.
- Secrets in logs or `Debug` output; key material is redacted (see
  `SecretSeed`).

## Boundaries that keep future clients possible

- UI and client logic reach native features only through the preload bridge,
  and stay free of Electron imports. Biome (`biome.json` overrides) enforces:
  - `apps/desktop/src/renderer` imports no `electron`, Node.js built-ins, or
    main-process or preload code;
  - `apps/desktop/src/shared` imports no `electron` or Node.js built-ins;
  - `packages/protocol` imports only files from its own `src` directory.
- Private keys live only in the Electron main process; the renderer receives
  signatures, never seeds.
