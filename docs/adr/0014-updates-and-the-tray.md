# 14. Updates and the tray

- **Status:** Accepted; amended by [ADR 0028](0028-linux-packages-and-windows-on-arm.md)
  (Linux packages, Windows on Arm)
- **Date:** 2026-11-27

## Context

People expect a chat app to stay current and stay reachable without thinking
about it, as Discord does: it updates itself while it starts, and closing its
window leaves it running in the tray so calls and notifications go on. The
architecture already says updates come only from GitHub Releases and the app
sends no telemetry. PartyCast's builds are not code-signed: the owner accepts
SmartScreen's and Gatekeeper's first-run warnings rather than pay for
certificates. Windows installs unsigned updates; macOS installs updates
automatically (Squirrel.Mac) only for Developer ID–signed apps.

## Decision

### Releases

- One version covers the repository. Pushing the tag `vX.Y.Z`, which must
  equal `apps/desktop/package.json`, runs `.github/workflows/release.yml`: a
  draft GitHub Release, the packages, `SHA256SUMS.txt`, then publishing once
  every build succeeded ([RELEASING.md](../../RELEASING.md)).
- Desktop packages: Windows NSIS x64; macOS dmg and zip for arm64 and x64,
  ad-hoc signed; Linux AppImage x64, named without its version so an update
  replaces it in place. Each comes with electron-builder's update metadata (`latest.yml`, `latest-mac.yml`, `latest-linux.yml`), whose sha512
  electron-updater checks every download against.
- electron-builder's `publish` names the GitHub repository so the app knows
  its feed; only the workflow uploads, and the app holds no token.

### Updating

- The main process updates with electron-updater from GitHub Releases over
  HTTPS. Its requests go through electron-updater's own session, which may
  reach only `github.com` and GitHub's release-asset hosts; the renderer gains
  no network reach. Checking sends GitHub nothing beyond its requests.
- How a copy installs depends on where it runs: the Windows installer and the
  AppImage install updates themselves; macOS says a version is out and opens
  its release page; Linux outside an AppImage, which electron-updater does not
  serve, points to the releases page without checking. Development and test
  builds do nothing, except against the e2e suite's fake feed. A feed with no
  release for the app yet counts as up to date; a missing feed (a private or
  renamed repository) is a failed check.
- "Update automatically" is on by default. At launch, a small window checks
  before the main window opens and, if a release is out, downloads it and
  restarts into it. The app opens anyway when the check fails or takes more
  than 10 seconds, when the download stalls for 15 seconds or takes more than
  three minutes in all, or at "Open now" in that window (the download finishes
  in the background); and it skips a release whose download failed before or
  whose install the last launch already tried, which stops an install that
  keeps failing from looping. The release is remembered as
  tried only once it is downloaded, just before the install.
- An install that fails (electron-updater reports an error, or the app has
  not started quitting five seconds after the installer ran, such as an
  AppImage in a folder it cannot write) leaves the app running: the release stays ready, the settings say the
  install failed, and the launch window gives way to the app.
- While running, the app checks every four hours and downloads in the
  background; a check that does not answer within a minute counts as failed. A
  downloaded release never restarts the app on its own: the title bar offers
  "Restart to update", and it installs on the next quit or launch. Settings'
  "Update" waits the same way when a call is on or work is unsent once the
  download is ready.
- Opening the app, which with the tray usually means a second launch, the tray
  icon or the dock rather than a cold start, also counts as opening it in
  Discord's sense: with automatic updates on, a downloaded release, and the
  window hidden in the tray, it restarts into the new version. It does not when
  a call, share or camera is on, or when work would be lost: drafts live only
  in memory, so a draft, a message being sent or waiting to be retried, or an
  invitation being joined keeps it from restarting. Nor does it restart a
  window already showing, for an app link, or into a release whose install
  failed or was already tried, since the Windows installer can only fail after
  the app has quit; the try is recorded before the restart. In all those cases
  it shows the window, with "Restart to update". "Update" in the settings downloads and restarts, unless a call,
  share or camera is on by then, when it waits for "Restart to update" too.
- With automatic updates off, the app only checks and shows "Update
  available"; nothing downloads without a click. The tray's update item does
  what the settings would: check, "Update to X", or "Restart to update".
- A check at launch that failed or timed out is retried 30 seconds after the
  window opens, not four hours later.
- Code signing (Authenticode, Developer ID with notarization) remains possible
  later. It would remove the first-run warnings and let macOS install updates
  itself, and needs no change to this design beyond configuration.

### The tray

- Closing the main window hides it, and the app keeps running in the system
  tray (the menu bar on macOS, with a template icon), unless the person turns off "Keep PartyCast
  running when I close the window". The tray opens the window, mutes and
  deafens while in voice, checks for updates and quits.
- Linux shows a tray icon only through a StatusNotifier host. The app asks the
  session bus for one at start; without one, or if the tray icon cannot be
  made, closing quits, so the app is never left running where nobody can reach
  it. Closing that quits goes through the app's quit, so voice is left first.
- While the window is hidden its own indicators cannot be seen, so the tray
  icon gains a red dot, and its tooltip names the microphone, screen or camera
  that is live (ADR 0008).
- Quitting, from the tray, the menu, an update or a system shutdown, first
  asks the window to leave voice, stopping capture and disconnecting from
  LiveKit, and waits at most three seconds for it.
- Opening at sign-in is left out: Electron offers it on Windows and macOS but
  not Linux.

## Consequences

- An update relaunches the app without the arguments it was started with:
  electron-updater starts the new version itself. Installed copies start
  without arguments; isolated profiles (`--user-data-dir`) are for development.

- Windows users see SmartScreen once per install, and macOS users must use
  "Open Anyway" once and update by hand ([install guide](../install.md)).
- A hidden window keeps its renderer running (`backgroundThrottling` off), so
  connections, voice and notifications behave as when it is shown.
- The release workflow uses no cache, so a poisoned cache cannot reach a
  published build; releases take longer to build than CI.
