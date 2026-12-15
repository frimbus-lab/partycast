# Moving the client to Rust: evaluation and plan

- **Status:** written as a proposal on 2026-12-15 and accepted by the owner
  the same day, with the answers under "Decisions".
  [ADR 0039](../adr/0039-a-rust-client-as-a-developer-preview.md) records the
  decision; [ADR 0002](../adr/0002-monorepo-and-languages.md) stays in force
  for the released client until Electron is retired.
- **Evidence:** [`discord-phoenix.md`](discord-phoenix.md) (what Discord has
  said) and [`rust-client-building-blocks.md`](rust-client-building-blocks.md)
  (the state of each Rust crate on 2026-12-15). Section numbers below, such
  as "blocks §2.3", point into those files. Claims about this repository
  were measured in it on the same day.

## Recommendation

1. **Target:** one Rust client on [GPUI](https://github.com/zed-industries/gpui)
   with the [LiveKit Rust SDK](https://github.com/livekit/rust-sdks) for
   media, in this repository, sharing `crates/protocol` and
   `crates/identity` with the server. LiveKit stays the unmodified Go
   sidecar. This is the same choice of UI framework as Discord's Phoenix and
   the same pairing Zed ships for its calls.
2. **Method:** build the new client beside the Electron one, against the
   unchanged protocol, and switch when it reaches parity. Discord does the
   same: Phoenix is an opt-in switch inside the existing app. No bridge
   between Electron and a Rust core is built, because it would be thrown
   away.
3. **Order:** start with measured spikes, not with the user interface. The
   interface is the larger part of the work and the smaller part of the
   risk. The risk is media on Windows, where three things PartyCast gets
   from Chromium today have no ready Rust answer: hardware H.264 encoding,
   hardware decoding, and showing video without copying each frame through
   the processor.
4. **Gate:** the Rust client replaces the Electron client only when it meets
   the targets Phase 3 already records (encoder, frame rate, latency, packet
   loss, game impact). PartyCast's promise is game-quality screen sharing; a
   lighter app that shares worse is not an improvement.

## What Discord did, and what it does not tell us

Discord's CTO announced on 2026-11-04 that the whole client moves to Rust:
Electron and React Native go away, desktop uses GPUI, and mobile keeps
native views driven by the same Rust code. Early access opened to Nitro
subscribers on 2026-12-10 (phoenix §1, §6).

What carries over to PartyCast:

- **GPUI is a credible base.** It is Apache-2.0, on crates.io as 0.3.0
  since 2026-12-09 in its own repository, with AccessKit adapters for
  Windows, macOS and Linux, and a component library (`gpui-component`
  1.0.0) with virtual lists, Markdown and themes (blocks §1).
- **A parallel client with an opt-in switch** is how a product with users
  makes this move.

What does not carry over:

- **Discord has published nothing about Phoenix's media path.** Its older
  posts describe a C++ engine on the native WebRTC library with "custom
  capture and encoding code" (phoenix §3). Discord arrived at this rewrite
  already owning the hard part. PartyCast would be building it.
- **Discord reportedly runs a private, heavily patched GPUI fork** (a
  self-identified engineer on Hacker News; phoenix §2). A fork is a cost a
  company of Discord's size carries more easily than this project.
- **The performance evidence is one screenshot and filmed demos**
  (phoenix §5). Discord has published no benchmark. There is no number here
  to promise PartyCast's users.
- **A webview reportedly remains** for Activities and YouTube (phoenix §2,
  relayed by outlets, original post not found).
- **Discord's stack is not Rust and Go.** Its only documented Go service,
  Read States, moved to Rust in 2020 over garbage-collection pauses. Its
  posts describe Elixir, Python, C++ and Rust, and none says anything still
  runs in Go (phoenix §7).

## Where PartyCast stands

Measured in this repository on 2026-12-15:

| Part                                             | Language        | Lines, without tests | Tests                             |
| ------------------------------------------------ | --------------- | -------------------- | --------------------------------- |
| `apps/server`                                    | Rust            | 42,500               | 12,700                            |
| `crates/protocol`, `identity`, `capture-sidecar` | Rust            | 7,800                | 2,600                             |
| `apps/desktop` renderer                          | TypeScript, CSS | 48,600 and 6,400     | 26,400                            |
| `apps/desktop` main process                      | TypeScript      | 22,300               | 15,600                            |
| `apps/desktop` shared, preload                   | TypeScript      | 4,200                | 700                               |
| `apps/desktop/e2e`                               | TypeScript      | 2,800                | 7,200 (54 specs, 299 screenshots) |
| `apps/watch`                                     | TypeScript      | 3,600 with tests     |                                   |
| `packages/identity`, `protocol`, `testing`       | TypeScript      | 7,300 with tests     |                                   |

- The first commit is from 2026-11-25 and the client is at 0.5.0, so about
  75,000 lines of client were written in three weeks. Writing a second
  client is within this project's reach; that is not where the plan can
  fail.
- All media goes through `livekit-client` on Chromium's WebRTC, in ten
  files under `renderer/voice`. Chromium supplies hardware encode and
  decode on every platform, echo cancellation, capture, simulcast and the
  worker and WebAssembly runtime for background blur.
- The server, the protocol, identity and the Windows per-application audio
  helper are already Rust. Half the stack needs no move.
- The roadmap already expects native work: Phase 7 names ScreenCaptureKit,
  Core Audio taps and PipeWire, and "a native capture and encode pipeline"
  is listed after 1.0, "only if measurements show Chromium is the
  bottleneck".

## What "Rust and Go" covers

Read here as: Rust for everything this project writes, Go only as the
upstream LiveKit server ([ADR 0006](../adr/0006-livekit-upstream-sidecar.md)).
No Go is written unless LiveKit itself must be patched, which ADR 0006
rules out. What stays outside the two languages after the move:

| What                                      | Why                                                                                                                                                                                                                                                                                   | Proposal                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `apps/watch`, the page for browser guests | A browser runs JavaScript. The LiveKit Rust SDK does not build for the browser; a maintainer wrote on 2026-11-14 that WASM "is no longer under development" (blocks §7). Rust compiled to WebAssembly would still call the JavaScript `livekit-client` through hand-written bindings. | Keep it in TypeScript as the one stated exception. It is 3,600 lines and has no Electron in it. |
| `apps/server/web` landing pages           | Same reason, a few hundred lines.                                                                                                                                                                                                                                                     | Keep.                                                                                           |
| libwebrtc                                 | C++, prebuilt, linked into the client by the LiveKit SDK. Chromium carries the same code today.                                                                                                                                                                                       | Accept; pin and verify the archive.                                                             |
| `packages/identity`                       | The second reference implementation of the identity specification, used only by the Electron main process.                                                                                                                                                                            | Owner's decision, see "Open questions".                                                         |
| `scripts/*.mjs`, Playwright               | Node.js tooling.                                                                                                                                                                                                                                                                      | Scripts move to a Rust `xtask` in the last phase; Playwright stays only for `apps/watch`.       |

## Options weighed

| Option                                                 | Meets "Rust" for the client         | Media                                                  | Verdict                                                                                                                                                                                                                        |
| ------------------------------------------------------ | ----------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **GPUI + LiveKit Rust SDK**                            | Yes                                 | Own work on Windows (below)                            | **Recommended.** In production at Zed with this pairing; Apache-2.0; accessibility through AccessKit.                                                                                                                          |
| Tauri 2 (system webview)                               | No: the UI stays TypeScript         | WebKitGTK and WKWebView are weak at WebRTC and capture | Rejected in ADR 0002 for that reason; nothing has changed.                                                                                                                                                                     |
| Tauri 3 with CEF                                       | No: UI stays TypeScript             | Chromium's, as today                                   | Alpha (`tauri-runtime-cef` 3.0.0-alpha.8, blocks §5.1). It keeps Chromium, so it keeps Chromium's footprint. It changes the shell and gains nothing the goal asks for.                                                         |
| GPUI shell with a hidden webview for media             | Partly                              | System webview (weak) or bundled Chromium              | Two runtimes, and the worst of both. Not even as a stepping stone.                                                                                                                                                             |
| Dioxus Native (Blitz)                                  | Yes                                 | Same as GPUI                                           | Blitz calls itself beta, for early adopters "on the bleeding edge" (blocks §5.2).                                                                                                                                              |
| Slint                                                  | Yes, with its own `.slint` language | Same as GPUI                                           | Royalty-free licence needs an attribution and forbids some redistribution; GPLv3 would put the combined app under GPLv3 (blocks §5.3). Conflicts with ADR 0007's Apache-2.0 without a maintainer's review.                     |
| egui, Iced, Makepad, Xilem, Floem, Freya               | Yes                                 | Same as GPUI                                           | Each misses something this app needs: Iced has no screen-reader support, Makepad declined it, egui is immediate-mode with open IME bugs, Xilem calls itself experimental, Floem has had no release in 13 months (blocks §5.2). |
| Move the main process to Rust first, keep the React UI | No                                  | Chromium's                                             | A bridge between Electron and a Rust core is real work with no life after the move.                                                                                                                                            |

## The target

```text
apps/client          the GPUI app: views, windows, tray, picker, updater
crates/client-core   no UI: server registry, sessions, REST and realtime
                     connection, chat and member stores, settings, themes,
                     linking, recovery, notification and update policy
crates/media         LiveKit room, audio devices and processing, capture,
                     encode, decoded frames, share statistics
crates/protocol      as today; the client uses the Rust types directly
crates/identity      as today; the client uses it directly
crates/capture-sidecar   as today
apps/server          unchanged
apps/watch           unchanged (TypeScript, browser)
```

Rules this keeps, in new words:

- **`client-core` and `media` import no GPUI**, as the renderer imports no
  Electron today. A mobile client could then drive native views from the
  same crates, which is what Discord says it does (phoenix §2).
- **The protocol stays the contract.** The server does not change. The
  compatibility suite (`scripts/compat-e2e.sh`) runs the new client against
  released servers.
- **Themes stay data.** A theme is already typed JSON tokens, not CSS
  ([`themes.md`](../themes.md)), so the 16 built-in themes and people's own
  files load unchanged; only the code that applies tokens is rewritten.
- **Tests get simpler.** `client-core` is tested in Rust against a real
  `partycast-server` in the same process, with the factories in
  `apps/server/tests/common`. Client and server then share one set of
  factories and one property-test library.

One rule needs a new answer. Today the renderer is untrusted and sandboxed,
and keys live in the main process ([ADR 0008](../adr/0008-desktop-security-baseline.md)).
A Rust client has no web content and no script to inject, which removes
most of that threat. It adds another: libwebrtc, in C++, decodes media from
other members inside the process, where Chromium ran it in a sandbox.
Proposal: device seeds and signing live in a small separate key process,
and the app receives signatures, never seeds, exactly as the renderer does
now. Media stays in the app's process, as in Zed, because moving decoded
video between processes costs the copies this move is meant to remove.

## What does not exist yet

Each row is something Chromium gives PartyCast today. "Close it" is the
preferred route; "Fallback" is what happens if that route fails its spike.

| Gap                                                                                                                                                                      | Evidence                                              | Close it                                                                                                                                                                                                                                                                                       | Fallback                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Hardware H.264 encode on Windows.** The SDK builds NVENC and VAAPI on Linux and VideoToolbox on macOS only; Windows gets software H.264.                               | Issue #1725, open; README hardware list (blocks §2.3) | Own pipeline in `crates/media`: Windows Graphics Capture to a Direct3D texture, the vendor's Media Foundation encoder, then the SDK's pre-encoded input (`capture_encoded_frame`). A share has one layer by design, so the missing simulcast for pre-encoded video (#1559) does not affect it. | A custom libwebrtc build with a Windows encoder (`LK_CUSTOM_WEBRTC`), offered upstream; or GStreamer's `livekitwebrtcsink` (talks to LiveKit; its hardware encoders were not checked in this research). |
| **Hardware decode on Windows.** None in the SDK; frames arrive as processor buffers.                                                                                     | blocks §2.3                                           | Measure software decode of one to four 1080p60 streams first. If it fails the target: a Media Foundation decoder to a Direct3D texture. Whether the SDK hands over encoded frames on the receiving side was not checked.                                                                       | Fewer or smaller watched streams on Windows until upstream has it.                                                                                                                                      |
| **Showing video in GPUI without a copy, on Windows and Linux.** `surface()` is macOS-only; Zed uploads each frame as an image elsewhere.                                 | `elements/surface.rs`; issue #14, open (blocks §1.6)  | Contribute texture compositing to GPUI issue #14, where an implementer has already volunteered.                                                                                                                                                                                                | A native child window per video tile, drawn by `crates/media`, with controls beside it instead of over it. A private fork only as the last resort.                                                      |
| **Selectable text outside an editor, and IME.** No selectable-text API in GPUI's core; open IME bugs on Windows and X11.                                                 | blocks §1.5                                           | `gpui-component`'s text view and Markdown renderer; test Portuguese dead keys (`~`, `´`, `^`) on all three systems in the first spike, since every Brazilian user types them.                                                                                                                  | Fix upstream; the bugs are in an Apache-2.0 repository.                                                                                                                                                 |
| **Push-to-talk on Wayland.** `global-hotkey` is X11-only on Linux.                                                                                                       | blocks §4.3                                           | The XDG GlobalShortcuts portal through `ashpd`.                                                                                                                                                                                                                                                | Say so honestly on compositors without the portal (principle 5 of the roadmap).                                                                                                                         |
| **Wayland capture.** The portal prompt on every capture start (#1730); PipeWire stub symbols in the prebuilt libwebrtc (#1770).                                          | blocks §2.6                                           | Capture with `ashpd` and `pipewire` in `crates/media`, with a restore token, and pass dmabuf frames to the SDK; do not link `libpipewire` beside the stubs until #1770 closes.                                                                                                                 | The SDK's own `DesktopCapturer`, with the repeated prompt.                                                                                                                                              |
| **Background blur.** MediaPipe runs in a browser worker today. No native processor in the SDK.                                                                           | blocks §6                                             | The same selfie model through ONNX Runtime (`ort`, still a release candidate) or `tract`, failing closed as [ADR 0037](../adr/0037-background-blur-runs-on-the-members-computer-and-fails-closed.md) requires. Model licence to be read from the model card first.                             | Ship the Rust client without blur, with the setting saying why.                                                                                                                                         |
| **Deep links and a single instance.** No maintained standalone crate.                                                                                                    | blocks §4.3                                           | Write it: a named pipe or Unix socket and the protocol registration in each installer. Small.                                                                                                                                                                                                  | None needed.                                                                                                                                                                                            |
| **End-to-end and visual tests.** 54 Playwright specs and 299 screenshots drive Electron. GPUI's test helpers "don't exercise native input or screen-reader integration". | blocks §1.7                                           | GPUI's `VisualTestContext` and headless rendering for views and screenshots; `client-core` tests against a real server; media tests against a real LiveKit as `test:livekit` does. Whether headless rendering works on runners without a GPU is a spike question.                              | Screenshot tests on a software Vulkan driver.                                                                                                                                                           |
| **Known SDK bugs for a share-first app.** 40 MB kept per video publish until the room closes (#1277); slow initial bitrate after a lost probe (#1818).                   | blocks §2.6                                           | Reproduce in the spikes; fix upstream or work around in `crates/media`.                                                                                                                                                                                                                        | Pin the SDK version that behaves.                                                                                                                                                                       |

macOS and Linux are in better shape than Windows: both have hardware encode
in the SDK and a zero-copy capture path (`CVPixelBuffer`, dmabuf). Windows
is where PartyCast's users and their games are, so it is spiked first.

## Plan

As in the [roadmap](../roadmap.md), a phase ends when its exit criteria are
met, not on a date. The Electron client keeps shipping until R6. From R1
on it takes fixes only; the client work of roadmap Phases 7 and 8
(macOS and Linux capture, per-application audio there, moderation views,
attachment previews, the accessibility audit) is built once, in the Rust
client. Server work is not affected.

### R0: Spikes and a baseline

Each spike is a small program under `spikes/`, closed with a go or no-go
recorded in its pull request, as Phase 0 did. Media spikes need a real
Windows computer with a graphics card: CI runners have none and the VPS
cannot run them. CI builds each spike; the owner or a tester runs it, and
it writes a report file.

0. **Baseline.** Record the Electron client's memory, processor use, start
   time and game impact when idle, in voice, sharing and watching four
   streams. Nothing has been measured yet, and without it no gain can be
   claimed.
1. **Windows share.** Capture, hardware encode and publish at 1080p60 and
   8, 12 and 20 Mbps through the SDK, watched in today's client, on NVIDIA,
   AMD and Intel graphics.
2. **Windows watching.** Decode and show one to four 1080p60 streams in a
   GPUI window; processor use and dropped frames, first with the SDK as it
   is.
3. **Voice.** Device selection, echo cancellation, noise suppression and
   gain from the SDK's audio processing; push-to-talk from a global key on
   Windows, macOS, X11 and Wayland; a two-person echo test against the
   Electron client.
4. **Chat in GPUI.** A virtualised list of 10,000 messages with Markdown,
   highlighted code, images, selection and copy across messages, Portuguese
   input, a built-in theme applied from its JSON, and the list read by
   NVDA, VoiceOver and Orca.
5. **Linux share.** Portal capture to VAAPI and NVENC on Wayland, and the
   X11 path.
6. **Tests and builds.** Headless GPUI screenshots in CI; build time and
   size of a client linked with libwebrtc on all five targets (Windows
   x64 and arm64, macOS arm64 and x64, Linux x64); `cargo deny` over the
   new dependency tree.

**Exit:** every spike decided. Go means spikes 1 to 3 meet the Phase 3
targets or have a fallback from the table that does. A no-go on 1 or 2
with no fallback stops the plan here, at the cost of the spikes, and the
Electron client continues.

### R1: Client core

- `crates/client-core`: what the main process and the renderer's stores do
  today, without UI, behind ports for the keystore, files, clock and
  network. The key process, if the owner accepts it.
- The ADR that supersedes ADR 0002, and the security ADR that supersedes
  ADR 0008, land with the first code.

**Exit:** a headless client built on the crate passes the join, chat,
reconnect, linking and recovery scenarios against a release server, and
replaces the scripted protocol client in `smoke`.

### R2: Shell and chat

- `apps/client`: window, title bar, server rail, channels, chat, members,
  join and first-run flows, settings, themes, both languages, tray,
  notifications, deep links, single instance.
- Accessibility is built in as views are written, not audited afterwards:
  GPUI gives a role no keyboard behaviour or focus by itself (blocks §1.4).

**Exit:** the Phase 2 and 2b exit criteria, met by the Rust client: a
tester goes from an invitation link to chatting in two minutes, picks a
theme and a picture once, and joins a second server in one click.

### R3: Voice

- `crates/media` with the room, audio devices, processing, speaking state,
  per-member volume, push-to-talk, cues, reconnects.

**Exit:** a five-person voice session mixing both clients for an evening,
with no echo reports and push-to-talk working behind a full-screen game.

### R4: Screen share, cameras and watching

- The share picker with thumbnails, capture and hardware encode on the
  three systems, presets, live changes, share health notes, per-application
  audio through the existing helper, cameras with simulcast, the voice view
  with up to four videos, the audience messages, watch links.
- Background blur last, or not in the first release (see the gap table).

**Exit:** the Phase 3 exit criteria, measured on the Rust client and
compared with the R0 baseline: the same or better encoder frame rate,
latency and game impact, with cameras on.

### R5: Packaging, updates and handover

- Installers for the formats of [ADR 0028](../adr/0028-linux-packages-and-windows-on-arm.md)
  and [ADR 0014](../adr/0014-updates-and-the-tray.md): NSIS for x64 and
  arm64, dmg and zip, AppImage, deb, rpm, pacman. `cargo-packager` covers
  all but rpm (blocks §4.4); rpm needs its own tool, not yet chosen.
- Updates from GitHub Releases with checked digests, reusing the server's
  own update code where it fits ([ADR 0015](../adr/0015-server-updates.md)).
- **Handover of identities.** Device seeds are encrypted with Electron's
  `safeStorage`, in Chromium's own format. The last Electron release
  re-stores the seed where the Rust client reads it, then updates to the
  Rust client. A person who skips that release recovers with the recovery
  phrase or a linked device, which Phase 5 already built.
- An opt-in period, as Discord's: both clients installable, the Rust one
  offered in Settings.

**Exit:** an alpha community runs the Rust client for two weeks; an
existing install updates into it and keeps every server without typing
anything.

### R6: Retire Electron

- Remove `apps/desktop`, the Electron-only parts of `packages/*`, their CI
  jobs and Biome overrides; move `scripts/*.mjs` to an `xtask`; rewrite
  `architecture.md`, `AGENTS.md` and the roadmap for the new layout.

**Exit:** `mise run check` needs Node.js only for `apps/watch`.

## What changes in the rules

- **ADRs to supersede or amend, in the pull request that starts R1:**
  0002 (languages), 0008 (desktop security), and, as their features are
  rebuilt, 0009 (test layers), 0014 (updates and tray), 0019 and 0036 (the
  picker's gate, written against an untrusted renderer), 0027 (transport
  of the helper's sound, now without a MessagePort or AudioWorklet) and
  0037 (blur). 0011, 0018, 0020 to 0025 and 0029 to 0035 describe behaviour
  and hold as written.
- **Dependencies.** This project has been removing dependencies (the `age`
  crate, `figment`, `livekit-api`). GPUI and the LiveKit SDK add several
  hundred crates and a prebuilt C++ archive of 107 to 259 MB per platform,
  downloaded at build time (blocks §2.4). The server's own tree does not
  grow, but `deny.toml`, the release-age check and the third-party notices
  must cover the client, and the archive must be pinned by digest.
- **Builds.** A client build needs clang 21 on Linux (Ubuntu 24 has 18)
  and far more disk than the VPS can spare. Client builds and tests run on
  GitHub's runners, not on the production host.
- **H.264.** Hardware encoders belong to the operating system, but the
  prebuilt libwebrtc bundles software H.264. Its licence files and the
  patent position were not inspected (blocks §2.4) and need a maintainer's
  review before a release, as `AGENTS.md` asks for licences.

## Risks

- **Windows media does not reach Chromium's quality.** The plan stops at
  R0 if so. This is the most likely way to lose.
- **GPUI changes under the client.** It is pre-1.0, its unreleased notes
  already list breaking changes, and `gpui-component` pins `gpui = "=0.3.0"`
  (blocks §1.2, §1.8). Pin both, upgrade deliberately, and keep GPUI types
  out of `client-core` and `media`.
- **A fork becomes necessary.** Discord reportedly has one of GPUI, and Zed
  ships the LiveKit SDK through a patched fork of a much older version
  (blocks §2.5). Each patch PartyCast needs goes upstream first; a fork is
  a decision for the owner, not a default.
- **Two clients for a while.** Every protocol change between R1 and R6 is
  implemented twice. Keeping Electron on fixes only bounds this.
- **Accessibility regresses.** Chromium gives screen-reader support for
  free; GPUI gives the means and leaves the work. It is in the R2 exit
  criteria for that reason.
- **The gain is smaller than hoped.** Discord's figures are unverified, and
  PartyCast has no baseline. R0 measures one before anything is promised.

## Decisions

The owner answered the open questions on 2026-12-15;
[ADR 0039](../adr/0039-a-rust-client-as-a-developer-preview.md) records them.

1. **Go.** Rust for everything this project writes, and the upstream LiveKit
   server.
2. **The watch page** stays TypeScript, a host's choice that is off by default,
   as it already is.
3. **`packages/identity`** goes when the Electron client goes.
4. **Order against 1.0.** The move happens before 1.0.
5. **Hardware for R0.** A Windows desktop with an RTX 4060 Ti, which also boots
   Linux; a Windows notebook with an RTX 5070; a MacBook Air M1. No AMD or Intel
   graphics card is at hand, so spike 1 covers NVIDIA first, and whatever the
   notebook's integrated graphics are.
6. **The key process.** Device seeds get a process of their own.

The client is built as **PartyCast Client Rust**, a developer preview, in
`apps/client`.
