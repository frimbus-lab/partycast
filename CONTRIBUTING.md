# Contributing to PartyCast

Thank you for helping. PartyCast is early, so the most valuable contributions
right now are discussions, reviews and focused pull requests that follow the
[roadmap](docs/roadmap.md).

## Before you start

- For anything larger than a small fix, open an issue first so we can agree on
  the approach.
- Read the relevant [ADRs](docs/adr). A change that contradicts one must add a
  superseding ADR.
- Protocol and identity changes follow [`docs/spec`](docs/spec). They update
  the specification, both reference implementations and the test vectors
  together. HTTP endpoints carry `#[utoipa::path]` annotations, and
  `mise run openapi:generate` rewrites [`openapi.json`](docs/spec/openapi.json)
  from them.

## Setup

```sh
mise install
mise run setup
mise run check
```

`mise run check` must pass before you request review; it is exactly what CI
runs. `mise run lint` runs the linters alone, and `mise tasks` lists each one.

Optional pre-commit hooks run the fast checks (formatting, Biome, spelling,
secrets) on staged files: `mise run hooks:install`, and
`mise run hooks:uninstall` to remove them.

## Pull requests

- Keep each pull request to one change, with tests.
- Use [Conventional Commits](https://www.conventionalcommits.org) for titles,
  e.g. `feat(server): issue invitation codes`.
- Contributions are licensed under [Apache-2.0](LICENSE), the same license
  as the project.
- Sign off every commit to certify the
  [Developer Certificate of Origin](https://developercertificate.org):

  ```sh
  git commit -s
  ```

## Tests

[ADR 0009](docs/adr/0009-testing-strategy.md) sets the strategy. For
TypeScript:

- `mise run test:js` runs the Vitest unit and property tests, and
  `mise run coverage:js` runs them with each package's coverage thresholds
  (`vitest.config.ts`), as `mise run check` does. Thresholds only move up.
- Property tests use [fast-check](https://fast-check.dev) through
  `@fast-check/vitest`. A failing test prints its seed; `FC_SEED=<seed>`
  replays it.
- Build test data with the factories in [`packages/testing`](packages/testing),
  which follow `docs/spec/openapi.json`, instead of hand-written fixtures.
  State only the fields the test is about. `build('Member')` returns exactly
  the `@partycast/protocol` type; `wire.build('Member')` also produces values
  a newer server may send, for decoder tests.
- `mise run mutants:js` runs StrykerJS on `packages/identity` and
  `packages/testing`, and fails below each package's `break` score; CI runs
  it weekly. Kill a surviving mutant with a test. Mark a mutant that cannot
  change behaviour with `// Stryker disable next-line <mutator>: <reason>`.
- Desktop unit tests cover code that runs without Electron: pure main-process
  modules under Node.js, and the renderer under jsdom with React Testing
  Library, talking to a test double of `window.partycast`.
- End-to-end tests (`mise run test:desktop`) launch the production build with
  Playwright, each with its own temporary `--user-data-dir`, so they never
  touch a real profile. Visual scenarios use Playwright screenshots; review
  every changed screenshot before updating a baseline.
- `mise run test:desktop-server` also starts a release `partycast-server` on
  a free loopback port and joins it from the app through `window.partycast`.

## Code standards

- Functions stay under about 30 lines, and Rust code is clippy-pedantic clean.
- Source files stay under 400 lines (`mise run lint:size`).
- The desktop renderer and shared code never import Electron or Node.js
  built-ins, and `packages/protocol` has no dependencies; Biome enforces both.
- TypeScript has no `any`, and every async operation handles its errors.
- Secrets and key material never appear in logs, errors or debug output.

## Security issues

Do not open public issues for vulnerabilities. Follow [`SECURITY.md`](SECURITY.md).
