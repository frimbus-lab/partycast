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

`mise run check` must pass before you request review; it is CI's Check job.
`mise run lint` runs the linters alone, and `mise tasks` lists each one.

### Before you push

CI on GitHub is the gate: run the cheap checks for what you changed, push, and
open a draft pull request for CI to validate. `scripts/pre-push.sh` picks those
checks, and the optional hooks below run it on every push. Mark the pull
request ready once "All green" passes.

Each Linux job of CI is one task, `mise run ci:<job>`, which runs on your
machine as it does on a runner (`mise tasks` lists them and what each needs).
`mise run ci:local` runs them for you when you would rather not wait for a
runner: it asks `scripts/ci-changes.sh`, the script CI uses, which jobs your
commits select, runs those one at a time in CI's order (with `CI=1`), and
prints each job's result and duration. Each job's output is also kept in
`target/ci-local/<job>.log`. `mise run ci:local -- --all` runs every Linux
job, and `mise run ci:local -- --from desktop` resumes at a job after a fix.

The Windows jobs cannot run locally. For a change that may behave differently
on Windows (paths, processes, file locking, the installer), let the draft's
Windows jobs pass before you ask for review.

Optional git hooks catch the common failures earlier: `mise run hooks:install`
adds them, and `mise run hooks:uninstall` removes them.

- Before each commit: formatting, Biome, spelling and secrets, on staged files.
- Before each push (`scripts/pre-push.sh`, a few minutes): the generated-file
  drift checks, the linters for the kinds of file the branch changes, and only
  the unit tests those changes affect (Vitest's `--changed` in each package,
  nextest on the changed crates and the crates that depend on them). It falls
  back to the full `test:js` or `test:rust` when it cannot tell what a change
  affects. It skips coverage and the slower jobs, which CI runs.

Skip a hook once with `git commit --no-verify` or `git push --no-verify`, or
set `LEFTHOOK=0`.

## Tests

`mise run check` runs the Rust and TypeScript suites under coverage. Rust
fails if line coverage drops below `rust_line_coverage_floor` in `mise.toml`.
The Rust test tasks, following [ADR 0009](docs/adr/0009-testing-strategy.md):

| Task                     | What it runs                                                 |
| ------------------------ | ------------------------------------------------------------ |
| `mise run test:rust`     | The Rust suites with cargo-nextest (`cargo test` also works) |
| `mise run coverage:rust` | The same under cargo-llvm-cov, printing a summary            |
| `mise run test:api`      | Schemathesis against a release server and `openapi.json`     |
| `mise run mutants:rust`  | cargo-mutants on the core modules; fails on any survivor     |
| `mise run test:image`    | The container image, driven by the protocol client (Docker)  |

`mutants:rust` runs on Linux only, the one platform where mise installs
cargo-mutants; CI's weekly mutation run covers everyone else.

- Use factories, not fixed fixtures. Server integration tests create data
  through the real API with `server.new_member()`, `new_channel(&admin)` and
  `new_message(&author)` from `apps/server/tests/suite/common`, setting only the
  fields the test depends on. Generated values come from the proptest
  strategies of `partycast-protocol`'s `arbitrary` feature.
- State rules from `docs/spec` as `proptest` properties, and turn any failure
  they find into an explicit test case. `PROPTEST_RNG_SEED` replays a run.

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
- `mise run mutants:js` runs StrykerJS on `packages/identity`, and fails
  below its `break` score; CI runs it weekly. Kill a surviving mutant with a
  test. Mark a mutant that cannot change behaviour with
  `// Stryker disable next-line <mutator>: <reason>`.
- Desktop unit tests cover code that runs without Electron: pure main-process
  modules under Node.js, and the renderer under jsdom with React Testing
  Library, talking to a test double of `window.partycast`.
- The server's invitation landing page script (`apps/server/web`) runs under
  jsdom against the real page template; the Rust tests cover the rest of the
  page.
- End-to-end tests (`mise run test:desktop`) launch the production build with
  Playwright, each with its own temporary `--user-data-dir`, so they never
  touch a real profile.
- Visual scenarios (`apps/desktop/e2e/*visual.spec.ts`, also part of
  `mise run test:desktop`) screenshot first run, joining, failures, the
  shell, chat and its message actions against a test community with fixed
  data and key, each scenario twice: PartyCast Classic in English and
  PartyCast Light in Portuguese, so every theme and language is rendered
  without every pair of them; its origin is masked, since its port varies. Emoji come
  from the system's colour emoji font, Noto Color Emoji on Linux
  (`fonts-noto-color-emoji`), which the suites check for first. Baselines live
  in `apps/desktop/e2e/__screenshots__` and are rendered on Linux, as in CI;
  other platforms skip them. After an intended visual change, run
  `xvfb-run -a mise run test:desktop-visual -- --update-snapshots`, review
  every changed image, and commit them with the change.
- `mise run test:desktop-server` also starts a release `partycast-server` on
  a free loopback port and joins it from the app through `window.partycast`.
- `mise run test:compat` checks that a released client still works with the
  server as this tree builds it: it checks out an earlier release (the newest
  one by default; `-- v0.3.0` names another) in a temporary git worktree and
  runs that release's own `test:desktop-server` suite against this tree's
  release server. The nightly workflow (`nightly.yml`) runs it for the newest
  release and for `v0.2.0`, not on pull requests; run it yourself before a
  release or after changing the API.
- In CI, Playwright retries a failed end-to-end test once. A test that passed
  only on retry is listed as flaky in the job's summary; fix it rather than
  relying on the retry. Unit tests never retry. `mise run e2e:stress` runs
  each test of the spec files you name (by default, those your branch
  changes) 10 times while pinned to two CPUs, and reports each test that
  failed as flaky or failing; `-- --repeat <n>` and `-- --cpus <list>` adjust
  it. A nightly workflow (`flake-hunt.yml`) repeats every end-to-end project
  and the LiveKit tests on main, and opens or updates one issue labelled
  `flaky` per flaky test.
- `mise run test:desktop-voice` (Linux, needs Docker) starts LiveKit in a
  container and a release server with voice on, joins a voice channel from
  the app with Chromium's fake microphone, and shares the display and a fake
  camera between two apps. Run it on a 24-bit display, as CI does
  (`scripts/on-display.sh mise run test:desktop-voice`).

## Code standards

- Functions stay under about 30 lines, and Rust code is clippy-pedantic clean.
- Source files stay under 400 lines of code, and test files under 800
  (`mise run lint:size`); blank and comment lines do not count.
- The desktop renderer and shared code never import Electron or Node.js
  built-ins, and `packages/protocol` has no dependencies; Biome enforces both.
- TypeScript has no `any`, and every async operation handles its errors.
- Secrets and key material never appear in logs, errors or debug output.

## Releases

Maintainers release by bumping the version and pushing a `vX.Y.Z` tag;
[RELEASING.md](RELEASING.md) has the steps and the dry run.

## Security issues

Do not open public issues for vulnerabilities. Follow [`SECURITY.md`](SECURITY.md).
