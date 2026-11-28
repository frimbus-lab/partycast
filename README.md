# PartyCast

Self-hosted voice, chat and game-quality screen sharing for your group.

PartyCast follows the TeamSpeak model: **anyone can host a server, and anyone
with an invitation joins it from the PartyCast app.** One server is one
community. There are no accounts to create: open an invitation link, pick a
nickname, and you're in. The host runs the server and pays its costs, and the
project operates no central service.

> **Status:** early pre-1.0 releases, for testing with friends. Chat, voice,
> screen sharing, cameras, profiles, server backups, desktop auto-updates and
> server update checks work; expect rough edges, and changes between versions.
> See the [roadmap](docs/roadmap.md).

## Install the app

Download PartyCast for Windows, macOS or Linux from the
[releases page](https://github.com/frimbus-lab/partycast/releases).
[docs/install.md](docs/install.md) walks through installing it, including the
one-time Windows SmartScreen and macOS Gatekeeper warnings, since the builds
are not code-signed.

## Host a server

Run `partycast-server` from the container image
`ghcr.io/frimbus-lab/partycast-server` or a release's static Linux binary.
[deploy/docker/README.md](deploy/docker/README.md) covers configuration,
backups, updates and voice with LiveKit.

## What 1.0 will do

- Text channels with replies, reactions, mentions and attachments
- Voice channels, push-to-talk and per-user volume
- 1080p60 screen sharing with per-application audio, watching up to four
  streams at once
- Webcams
- Windows, macOS and Linux clients
- A guided server setup: one command on a fresh VPS, with a printed owner
  invitation

## Repository layout

| Path                                   | What it is                                                                                                           |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `apps/server`                          | `partycast-server`, the Rust community server                                                                        |
| `apps/desktop`                         | The Electron app                                                                                                     |
| `crates/protocol`                      | Wire types, the source of the generated TypeScript in `packages/protocol`                                            |
| `crates/identity`, `packages/identity` | Reference implementations of the [identity specification](docs/spec/identity.md)                                     |
| `docs/`                                | [Roadmap](docs/roadmap.md), [architecture](docs/architecture.md), [decisions](docs/adr), [specifications](docs/spec) |
| `deploy/`                              | Development configuration and the container image; installers and templates arrive in Phase 4                        |

## Development

Install [mise](https://mise.jdx.dev), then:

```sh
mise install          # pinned Rust, Node and pnpm
mise run setup        # JavaScript dependencies and Rust crates
mise run check        # everything CI runs: lint, tests, generated-code and vector checks
mise run server:dev   # serve http://127.0.0.1:8480/.well-known/partycast, with LiveKit
```

`mise tasks` lists every task. Read [`CONTRIBUTING.md`](CONTRIBUTING.md) before
opening a pull request.

## License

PartyCast is licensed under [Apache-2.0](LICENSE): use it, modify it,
self-host it and build compatible software freely. The name and logo follow the
[trademark policy](TRADEMARKS.md). See [ADR 0007](docs/adr/0007-licensing.md).
