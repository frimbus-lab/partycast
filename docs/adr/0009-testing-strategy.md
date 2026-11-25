# 9. Testing strategy

- **Status:** Accepted
- **Date:** 2026-11-25

## Context

PartyCast promises that self-hosted servers and the desktop app keep working
across versions. The protocol is the contract between independently released
software, so breaking it silently is the costliest kind of bug. Tests must
give that confidence without fixed fixtures that rot as the schema evolves,
and every check must run on a contributor's machine exactly as in CI.

## Decision

- **Local first:** every suite runs through a `mise` task, with tool versions
  pinned in `mise.toml`. CI calls the same tasks and adds nothing of its own.
- **Layers:** the TypeScript column is in place. Rust tools marked _planned_
  are adopted as each lands; until then Rust tests run under `cargo test`.

  | Layer             | Rust                                              | TypeScript                      |
  | ----------------- | ------------------------------------------------- | ------------------------------- |
  | Runner            | `cargo test`; `cargo-nextest`, `rstest` (planned) | Vitest                          |
  | Coverage          | `cargo-llvm-cov` (planned)                        | `@vitest/coverage-v8`           |
  | Property tests    | `proptest` (planned)                              | `fast-check`                    |
  | Factories         | `proptest` strategies from wire types (planned)   | Arbitraries from `openapi.json` |
  | API contract      | Schemathesis against `openapi.json` (planned)     | (same)                          |
  | Mutation testing  | `cargo-mutants` (planned)                         | StrykerJS                       |
  | End to end        | Protocol client against a release build (`smoke`) | Playwright with Electron        |
  | External services | `testcontainers` (LiveKit, from Phase 3)          | `testcontainers` (from Phase 3) |

- **Generated data, not fixed fixtures:** test data comes from factories
  derived from the wire types. In TypeScript, `packages/testing` builds
  fast-check arbitraries from the components of `docs/spec/openapi.json`; in
  Rust, `proptest` strategies will do the same. A test states only the fields
  it cares about and overrides them. When the schema changes, the factories
  follow it, and tests that depend on the old shape fail to compile or fail
  loudly.
- **Strict and wire data:** the default factories produce exactly the
  generated protocol types: open enums take only known values, and optional
  fields are absent rather than `null`. Opt-in wire factories produce
  everything the OpenAPI document allows, including enum values a newer
  server may add, for tests of decoders and of tolerance to newer servers.
- **Reproducible randomness:** every random input can be replayed. A failing
  property or factory-built test reports its seed, and `FC_SEED` replays it.
- **Real dependencies over mocks:** server tests run the real router against
  a real SQLite database in a temporary directory. Client tests use the real
  identity code and, where a server is needed, a real `partycast-server`.
  Ports and adapters exist where a boundary is genuinely external (network,
  OS keystore, media server). Test doubles implement those ports, such as the
  preload bridge `window.partycast`; they never patch internals.
- **Protocol invariants as properties:** parsers and validators are
  property-tested against their specifications. Every wire type
  round-trips through JSON, and every documented endpoint will be fuzzed by
  Schemathesis for conformance with `openapi.json` (status codes, bodies, no
  server errors).
- **Thresholds:** CI fails when coverage of a package drops below its
  threshold in the Vitest configuration (and, once adopted, `mise.toml` for
  Rust). Thresholds only move up. Mutation testing runs weekly and on demand,
  because it is slow, and fails below each package's `break` score in its
  Stryker configuration. A surviving mutant in core logic (identity, sign-in,
  permissions, protocol parsing) is a bug to fix with a test. A mutant that
  cannot change behaviour is marked in place with a Stryker disable comment
  that says why.
- **Every change ships its tests:** a bug fix starts with a failing test;
  a feature lands with unit tests and, when it crosses a process boundary,
  an end-to-end test.

## Consequences

- Contributors can reproduce any CI failure locally with one `mise` command.
- Factories and contract tests add a little machinery, in exchange for tests
  that stay valid as the protocol grows.
- Weekly mutation runs make weak tests visible without slowing down pull
  requests, and a regression turns the run red.
