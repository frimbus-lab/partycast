# 8. Desktop security baseline

- **Status:** Accepted
- **Date:** 2026-11-25

## Context

The desktop app shows names, messages and media from community servers that
its user does not control, and its main process holds the keys that prove the
user's membership on every server. A compromised renderer must not be able to
read those keys, reach other servers, or run code outside its sandbox.

## Decision

- **Renderer isolation:** every window is sandboxed and context-isolated, with
  Node.js integration off. The preload script exposes one typed bridge,
  `window.partycast`, and nothing else.
- **Local origin:** the packaged renderer is served from `app://renderer`, a
  privileged custom scheme backed by the build output, with path traversal
  refused and a strict Content Security Policy (`script-src 'self'`, no
  `unsafe-inline` or `unsafe-eval`). `file://` is never used.
- **Default deny:** the main process denies every permission request,
  navigation, pop-up and `<webview>`, and cancels every network request whose
  origin is not on an allowlist. The allowlist holds the app's own origin and,
  as the client learns them, the origins and media URLs of joined servers.
  Each feature that needs a permission (for example screen capture) grants it
  narrowly in the change that introduces it.
- **IPC:** handlers accept calls only from frames on the app's own origin and
  validate every argument.
- **User intent:** joining a server, which widens the allowlist, needs a user
  action the main process can attribute: an invitation link the operating
  system delivered, or the user's answer to a native dialog. A pinned
  fingerprint changes only after the user forgets the server the same way.
- **Keys:** the device master seed is created and used only in the main
  process. It is encrypted with the OS keystore through Electron
  `safeStorage`. Where no keystore exists (Linux without a keyring), the seed
  is stored unencrypted and the app tells the user. An existing seed is never
  replaced automatically.
- **Profiles:** `--user-data-dir=<path>` runs an isolated profile, so several
  members can run on one machine and tests never touch a real profile.

## Consequences

- New native capabilities need an explicit, reviewed hole in the baseline,
  which keeps the attack surface visible in code review.
- The renderer cannot load remote scripts, styles or fonts; everything ships
  in the app bundle.
- End-to-end tests launch the production build and check the baseline on
  every platform.
