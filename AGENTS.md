# PartyCast Agent Instructions

PartyCast is a self-hostable, open-source group voice, chat and game-streaming
app: a Rust server (`apps/server`) plus an Electron client. One server is one
community. Read [`docs/architecture.md`](docs/architecture.md) for the rules,
[`docs/roadmap.md`](docs/roadmap.md) for what comes next, and
[`docs/adr`](docs/adr) for decisions already made.

## Working here

- Run commands through `mise` (`mise tasks` lists them). `mise run check` is
  exactly what CI runs; it must pass before you hand work back.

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
workspace `Cargo.toml`. Cargo has no release-age check of its own, so confirm a
crate version's publish date on crates.io before adding or bumping it.

## Code review standards

After any implementation, review it for:

- Functions longer than 30 lines; clippy enforces this for Rust
  (`clippy.toml`).
- Logic duplicated more than twice; extract it.
- `any` in TypeScript; use real types.
- Components with more than 3 props that belong in one object.
- Async operations without error handling.
- Secrets in logs or `Debug` output; key material is redacted (see
  `SecretSeed`).

## Boundaries that keep future clients possible

- UI and client logic reach native features only through the preload bridge,
  and stay free of Electron imports.
- Private keys live only in the Electron main process; the renderer receives
  signatures, never seeds.
