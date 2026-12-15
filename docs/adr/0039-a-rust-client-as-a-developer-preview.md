# 39. A Rust client on GPUI, built beside the Electron client as a developer preview

- **Status:** Accepted
- **Date:** 2026-12-15
- **Amends:** [ADR 0002](0002-monorepo-and-languages.md) (one Cargo workspace; the
  client's language and framework, for the preview only)

## Context

Discord announced in November 2026 that its clients move to Rust, the desktop one on
GPUI, the UI framework of the Zed editor, and opened it to testers in December as an
opt-in beside its Electron app. The owner wants PartyCast to make the same move: Rust
for everything this project writes, and Go only as the upstream LiveKit server
([ADR 0006](0006-livekit-upstream-sidecar.md)).

[`docs/research`](../research) holds what was found. In short: GPUI 0.3.0 is
Apache-2.0, on crates.io, with screen-reader adapters for the three systems, and is
pre-1.0; the LiveKit Rust SDK publishes and subscribes on the three systems; and on
Windows three things the Electron client gets from Chromium have no ready answer in
Rust: hardware H.264 encoding, hardware decoding, and drawing video without copying
each frame through the processor. Whether the move succeeds is decided there, not in
the interface.

[ADR 0002](0002-monorepo-and-languages.md) chose Electron because system webviews are
weak at WebRTC and capture. That reason stands, and it is not an argument against a
client with no webview at all.

## Decision

- **PartyCast Client Rust** is a second client, on GPUI, with the LiveKit Rust SDK for
  media when media arrives. It is a **developer preview**: it has no installer, no
  updates and no release; CI keeps each build for 14 days as an artifact. Its version
  stays at 0.0.x until it can join a server.
- **The Electron client stays the client.** ADR 0002's choice holds for what is
  released, and nothing here changes `apps/desktop`. The preview replaces it only when
  it meets the targets Phase 3 of the roadmap records for encoding, frame rate,
  latency and game impact, measured on real hardware; the ADR that retires Electron
  supersedes ADR 0002 then. [`rust-client-plan.md`](../research/rust-client-plan.md)
  has the phases.
- **A workspace of its own.** `apps/client` is a Cargo workspace beside the server's,
  with its own `Cargo.lock` and `deny.toml`; the root workspace excludes it. A UI
  framework brings about 650 crates, and the server's lock file, licences, notices,
  coverage and build time must not carry them. It uses `crates/protocol` and
  `crates/identity` by path, so the wire types and the identity code stay single. The
  same rules apply inside it: the lints of the root workspace, functions of 30 lines
  and files of 400, the three-day release-age window, crates.io as the only source.
  `mise run client:check` runs its checks, and the "Client preview" workflow runs that
  on Linux and builds the preview for Windows, macOS and Linux.
- **Two layers.** `apps/client/crates/core` holds what the client does without a user
  interface and never names GPUI; the app crate draws what it decides. This is the
  rule that keeps the renderer free of Electron today, in new words, and it keeps a
  mobile shell possible over the same code.
- **Accessible as it is written.** GPUI gives a control no role, name or keyboard
  behaviour by itself. Every control in the preview has a stable id, a role and a
  name, is reachable with Tab and works with Enter or Space, and its test uses the
  keyboard. The accessibility audit of Phase 8 then checks work already done.
- **Themes are the same files.** The preview reads the theme format of
  [`docs/themes.md`](../themes.md) and compiles in `apps/desktop/themes`, so the two
  clients cannot drift apart while both exist.
- **GPUI is pinned and not forked.** It is pre-1.0, so its version moves on purpose.
  A change PartyCast needs is offered upstream first; a fork is the owner's decision.
- **Decided by the owner on 2026-12-15, to land with the code they concern:**
  - Device seeds and signing will live in a small process of their own, and the app
    will receive signatures, never seeds, as the renderer does now
    ([ADR 0008](0008-desktop-security-baseline.md)). The reason is new: the app's
    process will hold libwebrtc, which decodes other members' media in C++, where
    Chromium ran it in a sandbox.
  - The watch page ([ADR 0038](0038-watching-a-screen-share-in-a-browser.md)) stays
    TypeScript, the one exception to "Rust and Go", because a browser runs JavaScript
    and the LiveKit Rust SDK does not build for it. It stays a host's choice, off by
    default, as it already is.
  - `packages/identity`, the TypeScript reference implementation of the identity
    specification, goes when the Electron client goes; the test vectors then hold the
    specification to its one implementation.
  - The move happens before 1.0, so the client work of Phases 7 and 8 is built once,
    in Rust.

## Consequences

- There are two clients until the preview is ready or is stopped. The Electron client
  takes fixes; new client features wait for the preview unless testers need them
  sooner. A protocol change in that time is implemented in both.
- The client's dependency tree needs three licenses the server's does not: MPL-2.0,
  BSD-2-Clause and CC0-1.0, each for crates used unmodified
  (`apps/client/deny.toml` names them). The app's notices must name them before
  anything is released.
- `mise run check` does not build the preview, so a change to `crates/protocol` or
  `crates/identity` can break it unseen locally. The workflow runs on those paths and
  catches it in the pull request.
- Building the preview needs system libraries on Linux (GPUI's Linux guide lists
  them), full Xcode on macOS and the Windows SDK on Windows. Contributors to the
  server need none of them.
- Media spikes need Windows computers with graphics cards, which CI does not have:
  CI builds them and a person runs them.
