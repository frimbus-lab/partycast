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

## Code standards

- Functions stay under about 30 lines, and Rust code is clippy-pedantic clean.
- Source files stay under 400 lines (`mise run lint:size`).
- The desktop renderer and shared code never import Electron or Node.js
  built-ins, and `packages/protocol` has no dependencies; Biome enforces both.
- TypeScript has no `any`, and every async operation handles its errors.
- Secrets and key material never appear in logs, errors or debug output.

## Security issues

Do not open public issues for vulnerabilities. Follow [`SECURITY.md`](SECURITY.md).
