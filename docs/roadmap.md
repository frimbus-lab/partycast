# Roadmap

PartyCast is self-hostable, open-source group communication with game-quality
screen sharing. Like TeamSpeak, anyone runs a **server** and anyone with the
**app** and an invitation joins it. **One server is one community.** The host
controls and pays for the server; the project operates no central service.

How the pieces fit is in [`architecture.md`](architecture.md); durable
decisions are in [`adr/`](adr); wire formats are in [`spec/`](spec).

## Principles

1. **Joining is effortless.** From an invitation link to voice, a person types
   one thing: their nickname. No account, email or password.
2. **Hosting is scriptable.** One guided command takes a fresh VPS to a working
   server and a printed owner invitation in about ten minutes.
3. **The stage wins.** Shared screens and cameras get the most space and
   bandwidth.
4. **Software, not a service.** No central directory, relay, telemetry or
   default server. Each host operates its own community.
5. **Degrade honestly.** Network, capture and platform limits are detected and
   explained in plain language, including what to ask the host.
6. **The protocol is the standard.** Server and client talk only through a
   versioned, published protocol, so third parties can implement either side.

## Version 1.0

| Area                | Included                                                                                                                |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Identity and access | Key-pair identity, invitations, request to join, server password, roles, linked devices, recovery                       |
| Text                | Channels, realtime messages, edit and delete, replies, reactions, mentions, unread state, typing, presence, attachments |
| Voice               | Multiple voice channels, mute, deafen, device selection, speaking state, per-user volume, push-to-talk                  |
| Screen sharing      | 1080p60 H.264, quality presets, four publishers per room, viewers choosing up to four streams, per-application audio    |
| Webcam              | Opt-in camera with simulcast and an adaptive grid                                                                       |
| Platforms           | Windows 10 22H2 and 11 (x64, arm64), macOS 14.2+ (Apple Silicon, Intel), Linux (AppImage, deb, rpm, pacman)             |
| Hosting             | Install script, setup wizard, `doctor`, backup and restore, update, Docker image, cloud-init and Coolify templates      |
| Moderation          | Kick, remove, ban, timeout, device revocation, audit log                                                                |
| Localization        | English and Brazilian Portuguese                                                                                        |

**Not in 1.0:** federation, public server discovery, mobile apps, a browser
client (beyond watching a screen share by link, which comes first, in 0.5.0:
[ADR 0038](adr/0038-watching-a-screen-share-in-a-browser.md)), direct messages, threads, bots, recording, transcoding, end-to-end
media encryption and PostgreSQL.

## Phases

Each phase ends when its exit criteria are met, not on a date. Early 0.x
releases, for testing with friends, ship from `main` as features land
([RELEASING.md](../RELEASING.md)); the alpha and beta below are milestones, not
version numbers.

### Phase 0: Foundations

- Monorepo, toolchain, CI on Linux, Windows and macOS, and contributor
  documentation.
- Identity and discovery specifications with two reference implementations.
- Server skeleton and desktop shell with the security baseline.
- Spikes, each closed with a go or no-go recorded in its pull request:
  1. Proxying LiveKit signaling on the server's own hostname.
  2. OS-protected device seeds and per-server keys on all three platforms.
  3. `partycast-server` supervising `livekit-server` as a child process.
  4. A 1080p60 H.264 screen share from Electron on Windows hardware.
  5. Adaptive camera quality alongside manually subscribed screen shares.

**Exit:** CI green on three operating systems; every spike decided.

### Phase 1: Server core

- SQLite storage and migrations; challenge authentication and sessions.
- Invitations, members, roles and permissions; `invite create`.
- Text channels: messages, edits, deletions, replies, reactions, mentions and
  read state.
- A realtime WebSocket with resumable reconnects, presence and typing.
- Rate limits and an audit log; the OpenAPI document.

**Exit:** a scripted protocol client completes join, chat and reconnect against
a release build; idle memory is below 50 MB.

### Phase 2: Client shell and joining

- Server registry, fingerprint pinning, network allowlist and deep links.
- First-run and join flows; the multi-server rail, channels, chat, members and
  notifications in both languages.
- Calm connection health: classified outages after a grace period, smart
  reconnects, messages queued while offline, and a network panel.
- The server's invitation landing page with download buttons per platform.
- Visual scenarios with screenshot tests.

**Exit:** a tester who did not build it goes from a chat-app link to chatting in
two minutes or less, typing only a nickname.

### Phase 2b: The user's home

The client holds the user's profile, appearance and devices
([ADR 0011](adr/0011-the-client-is-the-users-home.md)). It ships in this
order, so each step builds on the last:

1. **Window and settings:** a themed title bar with native window buttons,
   no menu bar, a settings store owned by the main process, and the User
   Settings view with sections for profile, appearance, voice and video,
   notifications, keybinds, language and advanced.
2. **Themes:** the token schema; built-in PartyCast Dark and Light, at least
   four dark and four light themes based on popular terminal color schemes,
   and High contrast; tweaks for accent, fonts, text size and density, theme
   import and export with contrast warnings, local custom fonts, and
   `docs/themes.md` for theme authors and AI agents.
3. **Profiles:** a default nickname that pre-fills joining; then, on the
   server, the blob store, profile pictures and `PATCH /api/v1/me`; then
   per-server profile overrides in the client.
4. **Devices:** microphone, speaker and camera selection with "System
   default", a microphone test, input sensitivity and push-to-talk. These
   arrive with Phase 3's voice client, which uses them.
5. **Portability:** export and import of client settings, without keys.

**Exit:** a tester picks a theme and a picture once. Joining a second server
then takes one click and shows that picture there.

### Phase 3: Voice, screen sharing and webcam

- Voice channels as LiveKit rooms; token issuance, webhooks, and voice presence
  that survives reconnects. One LiveKit may serve several servers.
- Voice controls, devices, speaking state, per-user volume and push-to-talk.
- The share picker, 1080p60 presets, the four-publisher cap, and a viewer with
  focus, grid, fullscreen, per-stream audio and statistics.
- Opt-in camera with simulcast, device settings, and adaptive tiles that share
  the stage with screen shares (moved up from Phase 6).
- A Rust capture sidecar for per-application audio on Windows, with explicit
  fallbacks.

**Exit:** a five-person session on a reference VPS meets the recorded encoder,
frame-rate, latency, packet-loss and game-impact targets, with cameras on.

### Phase 4: Self-hosting toolkit, then the alpha

- `install.sh`, the `setup` wizard (DNS, CGNAT detection, firewall, TLS,
  systemd, QR code), `doctor`, `update` and `rollback`. `backup` (scheduled,
  with retention), `export` and `import` landed early (ADR 0010), and so did
  update checks, `update-check`, `self-update` for release binaries and the
  backup before a migration (ADR 0015). The installer, `setup`, the server's
  own HTTPS with Let's Encrypt, `doctor`, `probe` and `rollback` have landed
  ([ADR 0026](adr/0026-the-self-hosting-toolkit.md)); they are tested in
  containers and with fakes, not yet on a fresh VPS.
- Docker image, cloud-init and Coolify templates, the hosting guide and sizing
  table. The image and its publishing with releases landed early
  (`deploy/docker`, `release-server.yml`); the cloud-init and Coolify
  templates and [the hosting guide](hosting.md) have landed, and the sizing
  table still needs figures measured on a reference VPS.
- The client's "Test this server" probe.

**Exit:** from the installer command to the first voice call on a fresh Ubuntu
VPS in ten minutes or less; a restore rehearsal succeeds; an alpha community
uses a 0.x release for two weeks.

### Phase 5: Devices and recovery

- Device linking by QR code and short code, the device list and revocation.
- Recovery phrase and admin recovery links.
- Request-to-join and server-password access modes.

All three have landed, with their end-to-end tests
(ADRs [0029](adr/0029-linked-devices-are-separate-keys-on-each-server.md) to
[0035](adr/0035-the-server-password.md)). A server takes requests to join
only when its host turns them on in the configuration.

**Exit:** linking a device restores every server in one action; all recovery
paths are covered by end-to-end tests.

### Phase 6: Cameras at scale

- Background blur, and camera quality tuned for large rooms. The camera itself
  arrives in Phase 3. Background blur has landed, on the member's computer with
  a bundled model, failing closed
  ([ADR 0037](adr/0037-background-blur-runs-on-the-members-computer-and-fails-closed.md));
  camera quality for large rooms has not.

**Exit:** ten cameras plus one 1080p60 share in one room without viewer frame
drops on reference hardware, with server egress recorded in the sizing guide.

### 0.5.0: Watching a share in a browser

- A member sharing a screen invites people to watch it in a browser, with
  no account and no install, by a link: a watch-only part of the browser
  guest client listed after 1.0, moved forward by the owner on 2026-12-07
  (issue #85, [ADR 0038](adr/0038-watching-a-screen-share-in-a-browser.md)).
  Off unless the host turns it on.

**Exit:** a browser guest watches and hears a share end to end against a real
LiveKit, cannot publish, and is disconnected when the link ends; the feature
passed a security review.

### Phase 7: macOS and Linux, then the public beta

- macOS: ScreenCaptureKit, Core Audio process taps.
- Linux: PipeWire portals, per-application audio. The four package formats
  and the Windows arm64 installer already ship
  ([ADR 0028](adr/0028-linux-packages-and-windows-on-arm.md)).
- Public website and documentation. Code signing (Authenticode, Developer ID
  with notarization) stays an option, not a plan
  ([ADR 0014](adr/0014-updates-and-the-tray.md)).

**Exit:** screen sharing with application audio works on all three platforms;
every installer is signed or has verified checksums.

### Phase 8: Hardening, then 1.0

- Moderation views, attachments with previews, link previews with SSRF
  protection.
- Accessibility audit (keyboard, screen readers, WCAG AA).
- External security review of identity, sessions, the allowlist and the
  sidecar; parser fuzzing; load tests at 100 members with 25 in voice.
- Protocol v1 frozen under `docs/spec`.

**Exit:** no open high-severity findings; the compatibility suite and the 0.x to
1.0 upgrade path pass.

## After 1.0

Unordered candidates: a native capture and encode pipeline (only if
measurements show Chromium is the bottleneck), a browser guest client that
does more than watch a share by link (chat, speaking), mobile
apps, an OIDC sign-in plugin, PostgreSQL, a bots and webhooks API, per-channel
permissions, threads, direct messages, search, and TURN over TLS on port 443.
