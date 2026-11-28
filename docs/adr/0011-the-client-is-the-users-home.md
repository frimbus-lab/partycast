# 11. The client is the user's home

- **Status:** Accepted; the clauses "Joining a server pre-fills the nickname" and
  "Each server either follows the default or has its own nickname and picture" are
  superseded by [ADR 0016](0016-profile-fields-fall-back-to-the-default-one-by-one.md)
- **Date:** 2026-11-26

## Context

PartyCast has no accounts and no central service. A person exists only as a
device identity (ADR 0003) and as a member of each server they join. Settings
such as the theme, the microphone or a profile picture therefore have no
natural home on any one server. People also expect what Discord gives them:
one profile used everywhere, overridable per community; their own look; and
their devices remembered.

## Decision

### Who owns what

| The client owns (the user's home)                 | The server owns (the broker)                     |
| ------------------------------------------------- | ------------------------------------------------ |
| Device identity and the list of joined servers    | Membership, roles and permissions                |
| The default profile: nickname and picture         | The profile each member shows in that community  |
| Per-server profile overrides                      | Channels, messages, reactions, read state, files |
| Appearance: theme, fonts, density, motion         | The community's name and structure               |
| Devices: microphone, speakers, camera, input mode | Voice rooms and who is in them                   |
| Notifications, keybinds, language                 | Audit log                                        |

A server never styles the client and never reads client settings. A client
sends a server only what that community needs to see: a nickname, a picture
and presence.

### Settings live in the main process

- One versioned `settings.json` in the app's data directory, written
  atomically and owner-only, validated against a schema and migrated forward
  on start. It replaces the renderer's `localStorage`.
- The renderer reads and changes settings only through the typed bridge
  (ADR 0008). Every change is validated in the main process and broadcast to
  every window.

### Profiles: a default and optional overrides

- The client stores a default nickname and a default picture. Joining a
  server pre-fills the nickname, so joining is one click.
- Each server either follows the default or has its own nickname and picture.
  When the default changes, the client updates every following server, at
  once if connected and otherwise on the next connection.
- The client crops pictures to a square, scales them to 512 px and removes
  their metadata before upload. The server re-encodes them anyway, never
  trusting the client, and stores them as blobs (ADR 0010).
- A member without a picture gets initials on a color derived from their
  member key, stable everywhere.

### Themes are data, not CSS

- A theme is a JSON document of typed design tokens: color roles, fonts, type
  scale, density and radii. A JSON Schema defines it. Values are parsed and
  normalized, so a theme cannot carry `url()`, selectors or script, and it
  can be shared safely.
- Built-in themes ship as the same JSON files: PartyCast Dark and Light,
  at least four dark and four light themes based on popular terminal color
  schemes (credited under their licenses), and a high-contrast theme. Users
  can tweak any theme (accent color, UI and code fonts, text size, density)
  and import or export their own.
- Importing or editing a theme checks text contrast against WCAG AA and
  warns, without blocking.
- Custom fonts are local files only (WOFF2, TTF or OTF, size-limited). The
  main process checks them, copies them into the app's data directory under a
  content hash and serves them on the app's own scheme. The renderer never
  loads fonts from the network.
- Arbitrary custom CSS is not supported. It would break on every update and
  defeat the safety of shareable themes.

### Window chrome follows the theme

The window has no system title bar. On Windows and Linux the native window
buttons are drawn as an overlay (`titleBarOverlay`) whose colors follow the
theme. That keeps Windows 11 Snap Layouts, accessibility and platform
behavior that hand-made buttons lose. On macOS the traffic lights sit inset
in the app's own header. The menu bar is hidden; its shortcuts stay.

### Devices are remembered, defaults are followed

- Each device setting offers "System default", which follows the operating
  system, and is the default.
- A chosen device is remembered by its ID and label. When it disappears, the
  client falls back by label, then to the system default. It notes the
  fallback in voice settings, never in a pop-up.
- Microphone and camera permissions are requested when the user first opens
  voice settings or joins voice, never at start.

## Consequences

- Moving to a new computer means moving the client's home. Device linking
  (Phase 5) carries the identity, servers and settings together. Until then,
  settings can be exported and imported, without keys.
- Profile changes cost one request per server. That is fine at the scale of
  the servers one person joins.
- The theme schema becomes a public format. Adding tokens is compatible;
  renaming them needs a migration in the client.
