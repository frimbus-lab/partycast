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
- **Layers:**

  | Layer             | Rust                      | TypeScript                 |
  | ----------------- | ------------------------- | -------------------------- |
  | Runner            | `cargo-nextest`, `rstest` | Vitest                     |
  | Coverage          | `cargo-llvm-cov`          | `@vitest/coverage-v8`      |
  | Property tests    | `proptest`                | `fast-check`               |
  | Factories         | `proptest` strategies     | `openapi.json` arbitraries |
  | API contract      | Schemathesis (`test:api`) | (same)                     |
  | Mutation testing  | `cargo-mutants`           | StrykerJS                  |
  | End to end        | Protocol client (`smoke`) | Playwright with Electron   |
  | External services | `testcontainers`, Phase 3 | `testcontainers`, Phase 3  |

- **Generated data, not fixed fixtures:** test data comes from factories
  derived from the wire types. In TypeScript, `packages/testing` builds
  fast-check arbitraries from the components of `docs/spec/openapi.json`. In
  Rust, the `arbitrary` feature of `partycast-protocol` provides `proptest`
  strategies for every wire type and for the text the specifications
  accept, and server test factories create real data through the API with
  them. A test states only the fields it cares about and overrides them.
  When the schema changes, the factories follow it, and tests that depend
  on the old shape fail to compile or fail loudly.
- **Strict and wire data:** the default factories produce exactly the
  generated protocol types: open enums take only known values, and optional
  fields are absent rather than `null`. Opt-in wire factories produce
  everything the OpenAPI document allows, including enum values a newer
  server may add, for tests of decoders and of tolerance to newer servers.
- **Reproducible randomness:** every random input can be replayed. A failing
  property or factory-built test reports its seed, and `FC_SEED` replays it;
  in Rust, `PROPTEST_RNG_SEED` does.
- **Real dependencies over mocks:** server tests run the real router against
  a real SQLite database in a temporary directory. Client tests use the real
  identity code and, where a server is needed, a real `partycast-server`.
  Ports and adapters exist where a boundary is genuinely external (network,
  OS keystore, media server). Test doubles implement those ports, such as the
  preload bridge `window.partycast`; they never patch internals.
- **Protocol invariants as properties:** parsers and validators are
  property-tested against their specifications. Every wire type
  round-trips through JSON, and every documented HTTP endpoint is fuzzed by
  Schemathesis for conformance with `openapi.json` (status codes, bodies, no
  server errors). The WebSocket upgrade, which Schemathesis cannot speak, is
  covered by the realtime tests.
- **Thresholds:** CI fails when coverage of a package drops below its
  threshold in the Vitest configuration, or line coverage of the Rust
  workspace drops below its floor in `mise.toml`. Rust coverage counts the
  product source files, including unit-test modules written inside them,
  and leaves out examples, `tests/` directories and the test-only files
  `arbitrary.rs`, `properties.rs`, `tests.rs` and `test_support.rs`.
  Thresholds only move up. Mutation testing runs weekly and on demand,
  because it is slow, and fails below each package's `break` score in its
  Stryker configuration, or on any surviving Rust mutant in the scope of
  `.cargo/mutants.toml`. A surviving mutant in core logic (identity, sign-in,
  permissions, protocol parsing) is a bug to fix with a test. A mutant that
  cannot change behaviour is marked with a Stryker disable comment, or an
  `exclude_re` entry in `.cargo/mutants.toml`, that says why.
- **Every change ships its tests:** a bug fix starts with a failing test;
  a feature lands with unit tests and, when it crosses a process boundary,
  an end-to-end test.

## Consequences

- Contributors can reproduce any CI failure locally with one `mise` command.
- Factories and contract tests add a little machinery, in exchange for tests
  that stay valid as the protocol grows.
- Weekly mutation runs make weak tests visible without slowing down pull
  requests, and a regression turns the run red.
