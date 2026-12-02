# 27. One application's sound, from a capture helper

- **Status:** Accepted
- **Date:** 2026-12-01
- **Amends:** [ADR 0019](0019-the-share-picker.md) ("Sound: the whole system's, or none")
- **Amended by:** [ADR 0036](0036-the-picker-stays-open-until-the-share-is-live.md) (a
  share that fails or is called off before it is live forgets the sound's choice too; the
  sound failing is not a share failure)

## Context

The only sound a screen share could carry was the whole system mix, which Electron
captures on Windows alone. It includes the voice call, so others hear themselves, and
every notification (issue #16). Windows 10 2004 and later can capture one process tree's
sound: `ActivateAudioInterfaceAsync` on the virtual process-loopback device, with
`PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE`. Electron does not expose it, and
[ADR 0002](0002-monorepo-and-languages.md) says native capture code is a Rust sidecar
process, not an addon. The capture gate of
[ADR 0008](0008-desktop-security-baseline.md) must stay narrow: a compromised renderer
must not turn this into "listen to any process". Issue #16 left open how the helper is
shipped, how the main process finds the chosen window's process, and macOS and Linux.

## Decision

### The helper

- **`partycast-capture`** (`crates/capture-sidecar`) is a small Rust executable, started
  by the main process for one share: `--window <handle> --app-pid <pid>`. It finds the
  window's process (for a Store app's frame, `ApplicationFrameHost.exe`, the process of
  its first child window owned by another process), refuses a process tree that holds
  the app itself (the app, or any process that started it, such as File Explorer, whose
  tree would carry the call), captures that process and its children as 48 kHz stereo
  16-bit PCM, and writes it to standard output in the versioned frames of
  [`spec/capture.md`](../spec/capture.md). It stops when its standard input closes,
  which is also what happens if the app dies.
- It uses the `windows` crate, behind `cfg(windows)`; everywhere else the same crate
  builds a helper that reports `unsupported`, so the workspace's Linux checks build and
  test everything else: the framing, the argument parsing, the process resolution
  behind a port, the sample clock and the pump loop. Unsafe code is denied in the crate
  and allowed only in its Windows module.
- Packets carry a position on the capture's sample clock, moved past stretches where
  Windows delivered nothing (it sends no packets while the application is silent), from
  each packet's capture time.

### The gate

- Only the main process's share picker, which the renderer can open but never answer
  ([ADR 0019](0019-the-share-picker.md)), names the window: the person picks a window
  source and "Only <application>", and the picker arms the app-audio service with the
  handle in that source's id (`window:<handle>:<n>`), which only a listed source can
  carry. The video is captured as before, through the gate, without system audio.
- The app's window then opens that choice, with no arguments, once, within 30 seconds;
  only the main window may. The service starts the helper for that handle alone, with
  the app's own process id. The renderer can stop the sound; it can never name a window
  or a process. What it can still do is what it could already: spend a choice the
  person just made.
- The sound stops when the share stops, the shared window or the application goes, voice
  ends, the window's page crashes, the app quits, or the helper fails.

### Supervision and untrusted output

- The main process reads the helper as untrusted: one frame at a time, at most 64 KiB of
  payload, judged from its header; one format; hello within 5 seconds, then something
  at least every 3 seconds; never more than a second of sound ahead of the wall clock.
  Anything else stops it as `protocol` or `stalled`. Stopping closes its input, then
  kills it after 2 seconds.
- **Restarts:** a helper that crashed or stalled after running at least 10 seconds is
  started again once, for the same window; any other failure, or a second one, ends the
  sound.

### Transport and playback

- **A MessagePort, straight to the audio thread.** The main process opens a
  `MessageChannelMain`, posts one end to the main window, whose preload script hands it
  to the page (the context bridge cannot carry ports), which transfers it to its
  AudioWorklet. Each 10 ms packet (about 1.9 KB) is one structured-clone message from
  the main process to the audio thread, with no hop through the page's main thread,
  which is busy with React, LiveKit and a 1080p60 encode beside a game. Chunked IPC
  would land on that main thread; shared memory needs cross-origin isolation the app's
  pages do not have, and a hand-rolled ring across processes for 192 KB/s is not worth
  its risk.
- **An AudioWorklet** from the app's own origin (`script-src 'self'` covers worklets; the
  Content Security Policy is unchanged), built by Vite as its own module, plays into a
  `MediaStreamAudioDestinationNode` in an AudioContext at 48 kHz. Its track is published
  as the share's `screenShareAudio` source, stereo, without DTX or RED, so viewers'
  per-stream volume and mute ([ADR 0018](0018-the-voice-view-and-watching-several-streams.md))
  apply unchanged.
- **The clock:** a one-second ring starts playing at 60 ms buffered, which bounds how far
  sound trails the picture. The helper's clock and the AudioContext's drift: while the
  buffer is more than 20 ms above the target, each 128-frame quantum skips one frame;
  more than 20 ms below, it holds one. An empty buffer plays silence and primes again;
  a discontinuity, a position going back, or a gap over half a second starts over; short
  gaps play as silence; past 200 ms the oldest sound gives way.

### Honest degradation

- The picker offers "Only <application>" for a window source, first and by default,
  where the helper can run; for a screen, it is disabled with "Choose a window…".
  Elsewhere it stays disabled with the reason: not Windows, Windows before 10 2004, the
  helper missing, or the server not allowing audio.
- When the sound cannot start or stops (`windowNotFound`, `ownProcess`, `accessDenied` for
  an elevated or protected process, `activationFailed`, `streamFailed`, `targetExited`,
  `crashed`, `stalled`, `protocol`, `missing`, `unsupported`), the share goes on **with
  video only**, and the voice panel says why, in English and Brazilian Portuguese. It
  never falls back to the system mix on its own: that would widen capture to the call
  and everything else the person did not choose. They can share again with "Full system
  sound".
- A process with no audio session is not an error: Windows delivers nothing, and the
  share is silent until the application plays.

### Shipping

- The Windows installer carries `partycast-capture.exe` in `resources/`, built in the
  release and desktop-build workflows for the installer's architecture
  (`--target x86_64-pc-windows-msvc`, and `aarch64-pc-windows-msvc` for an arm64 build),
  with the license texts of the crates it links in
  `resources/licenses/capture-THIRD_PARTY_NOTICES.txt`, generated by cargo-about as the
  server's are (`mise run notices:capture`). It is not signed, as nothing is
  ([ADR 0014](0014-updates-and-the-tray.md)).
- Development builds use `target/debug/partycast-capture(.exe)`, or
  `PARTYCAST_CAPTURE_HELPER`, which packaged builds ignore.

### Later

- macOS (ScreenCaptureKit can capture an application's sound) and Linux (PipeWire can
  link one application's output) fit the same helper, framing and gate; until then the
  option is disabled there with the reason.

## Consequences

- The Windows installer grows by the helper (a few hundred kilobytes), and the release
  needs Rust on its Windows runner.
- The label names the window ("Only Hades II"), not the executable: Electron's source
  carries the title, and a game's title is what people recognise.
- The process loopback itself runs only on Windows; CI checks the helper up to a real
  activation on a Windows runner where the audio service allows it, and the end-to-end
  sound needs a person on Windows to hear it.
- A silent application is never digitally silent: the engine dithers when it converts
  to 16-bit, so its samples sit within ±1 LSB (about −90 dBFS, inaudible; measured on
  Windows CI). It costs nothing extra in bitrate, because the share's audio is
  published without DTX, as music should be: Opus spends little on near-silence either
  way. A gate below a few LSB, in the helper or the worklet, would only matter if DTX
  were ever turned on for it; it is not worth adding until then.
- A launcher whose game runs outside its process tree (some stores start games through
  a broker) shares the launcher's silence; the person can pick the game's own window.
