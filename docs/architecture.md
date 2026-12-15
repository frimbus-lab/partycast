# Architecture

This document states how PartyCast is built and the rules changes must follow.
Decisions and their reasons are in [`adr/`](adr); wire formats are in
[`spec/`](spec).

## Overview

```text
 ┌──────────────────────── PartyCast app (Electron) ───────────────────────────┐
 │ main process: device keys · server registry · network allowlist · updater   │
 │   · capture sidecar supervisor · deep links                                 │
 │ renderer (React): UI · one connection per server · one voice session        │
 └───────────────┬───────────────────────────────────────┬─────────────────────┘
          HTTPS + WSS (443)                        WebRTC media (7881/tcp,
                 │                                 7882/udp, TURN 3478/udp)
 ┌───────────────▼──────────── host machine ─────────────▼─────────────────────┐
 │ partycast-server (Rust, one binary)           livekit-server (upstream)     │
 │  · REST API and realtime WebSocket            · SFU: forwards media,        │
 │  · invitation landing pages, the watch page     never transcodes            │
 │  · identity, members, roles, chat             · embedded TURN               │
 │  · SQLite and attachment files                                              │
 │  · TLS (ACME) or behind a reverse proxy                                     │
 │  · proxies LiveKit signaling on its own hostname                            │
 │  · issues LiveKit tokens, receives webhooks                                 │
 │  · optionally supervises livekit-server                                     │
 └─────────────────────────────────────────────────────────────────────────────┘
```

For a host there is one service, one configuration file, one data directory
and one hostname.

## Repository

| Path                     | Contents                                                                                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/server`            | `partycast-server`                                                                                                                              |
| `apps/desktop`           | Electron main process, preload bridge and React renderer                                                                                        |
| `apps/watch`             | The watch page, where a guest watches a screen share in a browser                                                                               |
| `apps/client`            | PartyCast Client Rust, a developer preview on GPUI; a Cargo workspace of its own ([ADR 0039](adr/0039-a-rust-client-as-a-developer-preview.md)) |
| `crates/protocol`        | Wire types; source of the generated TypeScript in `packages/protocol`                                                                           |
| `crates/identity`        | Rust reference implementation of the identity specification                                                                                     |
| `crates/capture-sidecar` | `partycast-capture`, the Windows helper that captures one application's sound                                                                   |
| `packages/identity`      | TypeScript reference implementation, for Node.js and Electron main                                                                              |
| `deploy/`                | Development configuration, container image, installers and templates                                                                            |
| `docs/`                  | This document, the roadmap, ADRs and specifications                                                                                             |

Rules:

- Rust types in `crates/protocol` are the single source of the wire format.
  Generated TypeScript is committed, and CI fails if it drifts.
- UI and client logic never import Electron. They reach native features only
  through the typed bridge exposed by the preload script, so a browser or
  mobile client stays possible.
- Files stay under about 400 lines of code and functions under about 30.

## Server

- **Storage:** one data directory holding `partycast.db` (SQLite, WAL mode),
  `blobs/` (content-addressed) and `keys/` (owner-only permissions), as
  [`docs/spec/data.md`](spec/data.md) specifies. Backups, export and import
  share one encrypted archive: an online-backup snapshot of the database,
  the keys and the blobs ([ADR 0010](adr/0010-data-storage-and-portability.md)).
- **Media:** one LiveKit room per voice channel, named after the server's
  fingerprint so several servers can share one LiveKit. The server issues
  tokens whose grants are limited to that room and to the sources the
  member's role may publish, learns who is in voice from webhooks and
  periodic listings, and enforces stream caps through grants and webhooks
  ([`spec/voice.md`](spec/voice.md)). A watch link, when the host allows
  them, has a room of its own beside the voice channel's, where the sharer
  publishes their share again and browser guests only subscribe
  ([ADR 0038](adr/0038-watching-a-screen-share-in-a-browser.md)).
- **Watch page:** a page for browser guests (`apps/watch`, plain TypeScript and
  livekit-client), embedded in the binary at compile time. `apps/server/build.rs`
  includes its build output when `WATCH_PAGE_DIST` names it, so cargo never runs
  Node.js; a build without it, such as a plain `cargo build`, serves a page that
  says so. Release binaries and images always carry the real page, and their
  checks fail on the placeholder ([RELEASING.md](../RELEASING.md)). It is served
  under `/watch` with a Content Security Policy that allows only its own files and
  connections to the server and its LiveKit.
- **Configuration:** one TOML file, `/etc/partycast/partycast.toml` unless
  another is named, overridable by `PARTYCAST_*` environment variables.
  Unknown keys are errors.
- **Exposure:** the server binds to loopback by default and is published either
  with its own TLS listener, which gets a Let's Encrypt certificate through
  the TLS-ALPN-01 challenge on port 443, or behind a reverse proxy.
- **Hosting:** `install.sh` installs the server and LiveKit, verified, and
  `setup` configures the host step by step with consent; `doctor` checks it
  and `rollback` undoes an update ([ADR 0026](adr/0026-the-self-hosting-toolkit.md),
  [hosting guide](hosting.md)).

## Networking

| Port        | Protocol | Purpose                                              |
| ----------- | -------- | ---------------------------------------------------- |
| 443         | TCP      | HTTPS, realtime WebSocket, proxied LiveKit signaling |
| 7881        | TCP      | ICE over TCP fallback                                |
| 7882        | UDP      | WebRTC media, one multiplexed port                   |
| 3478        | UDP      | Embedded TURN for restrictive networks               |
| 30000–40000 | UDP      | TURN relay allocations                               |

## Desktop security

The renderer displays content from servers the user does not control, so it is
treated as untrusted ([ADR 0008](adr/0008-desktop-security-baseline.md)):

- The renderer is sandboxed, context-isolated and has no Node.js access. It is
  served from `app://renderer` with a strict Content Security Policy and no
  remote code. The policy's one allowance beyond `'self'` is
  `'wasm-unsafe-eval'`, so background blur can compile the WebAssembly the app
  ships; `eval` stays refused
  ([ADR 0037](adr/0037-background-blur-runs-on-the-members-computer-and-fails-closed.md)).
- The main process denies every permission except the microphone and camera
  for the app's own pages, full screen for them (a watched stream, entered
  only on a click; [ADR 0018](adr/0018-the-voice-view-and-watching-several-streams.md)),
  and one screen capture just after the person chooses a source in the main
  process's own picker window, which the app's pages can open but never answer
  ([ADR 0019](adr/0019-the-share-picker.md)). After Go live the picker stays open
  until the main window reports the share live or failed, once, with a code from a
  closed set the picker words itself; a failure forgets the choice, and choosing again
  is a new one ([ADR 0036](adr/0036-the-picker-stays-open-until-the-share-is-live.md)).
  (Electron's permission request does not
  name its source, so a compromised page could spend that one capture on
  another source, with audio only if audio was chosen; the person's own share
  then fails.) A packaged build refuses to start with any of Chromium's switches
  that would answer a capture or device request itself or put a fake or a file in a
  device's place (`--use-fake-ui-for-media-stream` and the rest, listed in
  `apps/desktop/src/main/capture-switches.ts`); unpackaged builds keep them for the
  tests. It denies every navigation, pop-up and webview,
  and blocks every network request outside an allowlist of the app itself and
  the servers the user has joined.
- One application's sound comes from the capture helper, a separate process the
  main process starts for the window chosen in its own picker, and for nothing
  else: the main window can open that choice once and close it, never name a
  window or a process, and the helper refuses a process tree that holds the app.
  The helper's output is untrusted: bounded, versioned frames
  ([`spec/capture.md`](spec/capture.md)), a format, a deadline and a rate it must
  keep, or it is stopped ([ADR 0027](adr/0027-one-applications-sound-from-a-capture-helper.md)).
- IPC handlers accept calls only from the app's own origin and validate every
  argument.
- Device seeds and signing stay in the main process. The renderer receives
  public keys and signatures, never secrets.
- Server-provided text is rendered by a parser that emits React elements; no
  server HTML reaches the page.
- Files sent with messages are fetched with the session from the server's own
  origin; the renderer shows an image only after reading its header itself
  (PNG, JPEG, GIF or WebP, bounded in bytes and pixels), and names are text.
  Saving goes through the main process, which checks the server is joined,
  sanitizes the name, asks where in a native dialog and downloads through the
  app's session; nothing is opened or run
  ([ADR 0025](adr/0025-file-attachments.md)).
- Closing the main window keeps the app running in the system tray, where the
  tray icon shows a live microphone, screen share or camera while the window
  is hidden ([ADR 0014](adr/0014-updates-and-the-tray.md)).
- System notifications come only from the main process, through a validated
  IPC request it checks against the joined servers and this device's
  notification settings, which it stores; the renderer's web `Notification`
  permission stays denied. Drafts stay in the renderer's memory and are never
  written to disk.

## Media policy

- **Screen sharing:** H.264, one layer, dynacast, `contentHint = "motion"`,
  `degradationPreference = "maintain-framerate"`, Full HD at 60 frames a
  second, at presets of 8, 12 and 20 Mbps (Balanced, High, Maximum) chosen in
  the share picker, remembered, and changeable while live
  ([ADR 0019](adr/0019-the-share-picker.md)). Full HD is a box, not a shape:
  the capture asks for an ideal 1920×1080 with nothing exact, so Chromium
  scales a screen or window to fit within it in its own shape (an ultrawide
  3440×1440 screen sends 1920×804, a portrait one 608×1080), and viewers see
  every share whole, letterboxed in tiles, focus and full screen.
- **The sharer is told how the share goes:** its outbound video statistics are
  read every four seconds while it is live, and the voice panel says, politely,
  when for five readings in a row it is encoded on the processor instead of
  the graphics card, or held back by the processor or the connection, and what
  may help; the note goes after five readings without it. One note at a time:
  the connection's, then the encoder's, then the processor's. A frame rate
  below the preset's is not reported, since a capturer that sends frames only
  when the picture changes sends few of a still screen. The app never changes
  the quality by itself, and the statistics stay on the computer.
- **A share in the background:** the main window never throttles its page
  when hidden, minimised or covered ([ADR 0014](adr/0014-updates-and-the-tray.md)),
  so the statistics, reconnection and the push-to-talk release delay keep
  their timing behind a full-screen game; capture and encoding do not depend
  on the window being shown. The display is kept from sleeping
  (`powerSaveBlocker`, `prevent-display-sleep`) exactly while the member shares
  or has chosen streams to watch, following the live media the renderer
  already reports for the tray, and released when the share stops, voice
  ends, or the page crashes, reloads or closes.
- **Watching:** in the voice view, viewers subscribe explicitly, up to four
  videos (screen shares and cameras together); stopping, an ended track or
  going back to chat unsubscribes. A video that disappears with its member,
  as when their connection starts over, keeps its place for a 15-second
  grace period and is subscribed again if they publish it again. Cameras shown in participant cards are
  subscribed while shown, at the layer their size picks. Each share's sound
  has its own volume and local mute, kept for the session; muting keeps it
  subscribed. The app warns, never acts, when the videos watched look like
  more than the downlink sustains
  ([ADR 0018](adr/0018-the-voice-view-and-watching-several-streams.md)).
- **Audience:** viewers tell the sharers they watch, with LiveKit data
  messages sent only to them, so a sharer sees who watches; tokens allow data
  publishing for this alone, and the client ignores every other topic
  ([ADR 0020](adr/0020-who-is-watching-over-livekit-data-messages.md)).
- **Speaking and cues:** speaking rings follow LiveKit's active speakers and
  each microphone's level heard locally, so they light on the first syllable;
  short synthesised chimes mark joining, leaving, others arriving and
  departing, and muting, never while deafened.
- **Cameras:** captured at up to 720p and 30 frames a second, simulcast in
  three layers (720p, 360p, 180p), quality chosen by tile size. A camera is on
  only after the member turns it on. Off stops the device, never just mutes
  it, and so do leaving, a full reconnect (not a resume, which keeps media
  flowing), a revoked permission and the camera going away; it is never
  replaced by another camera without the member.
- **Background blur:** off by default; on, the camera is captured and sent at
  360p and 24 frames a second in two layers, segmented on the member's computer
  by MediaPipe's selfie model in a worker, from files the app ships. It fails
  closed: only blurred frames reach LiveKit, so a blur that cannot start, or
  stops, keeps the camera off and says why; one that falls behind is said to,
  never turned off
  ([ADR 0037](adr/0037-background-blur-runs-on-the-members-computer-and-fails-closed.md)).
- **Subscriptions:** the client connects with `autoSubscribe: false` and
  `adaptiveStream: true`. Viewers subscribe to screen shares explicitly; camera
  quality follows tile size. Because screen shares have a single layer,
  adaptive stream can only pause one that is hidden, never lower its quality.
- **Voice:** Opus with DTX, noise suppression, and push-to-talk or push-to-mute.
- **Screen-share audio:** the system mix where Electron can capture it, which
  is Windows only and includes the call itself; macOS and Linux share video
  only for now.
- **Per-application audio:** on Windows 10 2004 and later, the sound of the
  shared window's process tree alone, offered first for a window, captured by
  the capture helper and played through an AudioWorklet into the share's
  `screenShareAudio` track, about 60 ms behind, with the drift between the two
  clocks corrected a frame at a time. If process capture fails, the client says
  so and the share goes on with video only; it never widens capture to the
  system mix by itself
  ([ADR 0027](adr/0027-one-applications-sound-from-a-capture-helper.md)).

## Distribution and trust

- Windows (an NSIS installer each for x64 and arm64), macOS (dmg and zip,
  arm64 and x64) and Linux x64 (AppImage, deb, rpm and pacman) builds come
  from GitHub Releases, with `SHA256SUMS.txt`, and from no package repository.
  Each Windows installer carries the capture helper, built for its
  architecture, and its notices. Builds are not code-signed; macOS builds are
  ad-hoc signed ([ADR 0014](adr/0014-updates-and-the-tray.md),
  [ADR 0028](adr/0028-linux-packages-and-windows-on-arm.md),
  [install guide](install.md)).
- Updates come only from GitHub Releases, over HTTPS, never from community
  servers. The Windows installers and the AppImage update themselves, each to
  its own architecture, and check each download's sha512 against the
  release's `latest*.yml`; macOS and the deb, rpm and pacman packages, which
  their package manager owns, only say a version is out and open its release
  page. The updater's requests go through their own session, which may reach
  GitHub's release hosts and nothing else.
- Server releases are static binaries for x86_64 and aarch64 plus a container
  image, with checksums, attestations and an SBOM.
- Servers check GitHub Releases for a newer version at start and daily, with
  nothing but a version `User-Agent`, and hosts can turn that off. Servers
  never replace themselves in a container; hosts update the image tag, and
  a migration backs up first ([ADR 0015](adr/0015-server-updates.md)).
- The app sends no telemetry; checking for updates sends only GitHub's own
  requests.

## Versions

Dependencies track their latest stable releases, delayed by a three-day
release-age window (pnpm `minimumReleaseAge`, mirrored by Renovate). Electron
follows each new stable major within four weeks; the bundled LiveKit server
moves forward after the media end-to-end tests pass. The server, the app and
the protocol use semantic versioning; see the
[discovery specification](spec/discovery.md) for protocol compatibility.
