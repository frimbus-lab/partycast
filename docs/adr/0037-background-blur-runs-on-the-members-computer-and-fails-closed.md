# 37. Background blur runs on the member's computer and fails closed

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

Members asked to blur what is behind them on camera (roadmap Phase 6). Blurring needs a
model that tells the person from the background in every frame. That raises four
questions the camera so far did not:

- **Where the model comes from.** Most web examples load the model, the WebAssembly
  runtime and the loader script from a CDN at run time. PartyCast is self-hosted: it
  must work with no internet beyond its own server, and the renderer may not load remote
  code at all ([ADR 0008](0008-desktop-security-baseline.md)).
- **What a failure shows.** A member who turned blur on has said what may be seen of
  their room. A frame of their camera sent unblurred, even for a moment while the model
  loads, breaks that.
- **The Content Security Policy.** WebAssembly cannot be compiled under
  `script-src 'self'` alone.
- **The cost.** The same computer is usually running a game and encoding a screen share.

## Options considered

Both candidates are Apache-2.0, run the same MediaPipe selfie segmentation model, and
can load every asset from the app's own origin.

|                     | `@livekit/track-processors` 0.8.3                                                                                                                                                                | `@mediapipe/tasks-vision` used directly                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| What it is          | LiveKit's wrapper around MediaPipe, plugged in with `LocalVideoTrack.setProcessor`                                                                                                               | Google's Image Segmenter task; PartyCast writes the pipeline |
| MediaPipe it brings | Pins 0.10.14 (2024) exactly                                                                                                                                                                      | Any version                                                  |
| Assets              | CDN URLs by default; `assetPaths` overrides them                                                                                                                                                 | Paths given to the task                                      |
| Fails closed?       | **No.** Its transformer sends the first camera frame unprocessed "as a less jarring initial state" while it segments, and passes frames through unprocessed when it is disabled or has no canvas | PartyCast decides what reaches the publisher                 |
| Where it runs       | Segments on the main thread (the comment there says it blocks the event loop "for tens to ~100 ms")                                                                                              | A worker of PartyCast's own                                  |

`@mediapipe/tasks-vision` 1.0 and later (1.2.3 is the newest older than the release-age
window) send usage metrics to Google. The 1.x bundle starts a logger with every task
that posts to `https://odml.pa.googleapis.com/v1/log` every minute, and its README asks
apps to get users' consent for it. 0.10.35, the last 0.10 release (2026-04-27), has no
such code: its bundle names no host at all. The network allowlist (ADR 0008) would cancel
the 1.x request, but PartyCast does not ship code whose purpose is to phone home.

## Decision

### The library and the model

- **`@mediapipe/tasks-vision` 0.10.35**, used directly, held below 1.0 (the Renovate
  rule and the pnpm catalog say why). Moving to 1.x needs a way to turn its metrics off
  and a new decision. The package ships no license file, so
  `apps/desktop/licenses/@mediapipe/tasks-vision` holds the Apache License 2.0 text of
  its source repository, google-ai-edge/mediapipe.
- **The landscape selfie segmenter** (`selfie_segmenter_landscape.tflite`, float16,
  version 1, 144 × 256 input, 250,177 bytes). It is made for video calls and is the
  cheapest of the two selfie models (see below). Google's model card, dated
  2021-05-06, says it is licensed under the Apache License 2.0. The file is committed
  to the repository with its source URL, version and SHA-256 beside it
  (`apps/desktop/src/renderer/voice/blur/model/PROVENANCE.md`). A unit test checks the
  hash, so the model changes only on purpose, and the installers carry its notice in
  `resources/licenses`.
- Only the SIMD module build of the WebAssembly runtime is bundled
  (`vision_wasm_module_internal.wasm`, 11,153,641 bytes, and its 322,082-byte loader).
  Electron's Chromium (156) always has WebAssembly SIMD, so the non-SIMD fallback is
  not shipped.

### Where it runs

In a dedicated module worker, with Chromium's insertable streams. The main thread wraps
the raw camera track in a `MediaStreamTrackProcessor`, creates a
`MediaStreamTrackGenerator`, and transfers the processor's readable side and the
generator's writable side to the worker. The worker segments each frame and composites
it on `OffscreenCanvas`es. The generator's track is what LiveKit publishes. The main
thread, where React and LiveKit run, never waits on a segmentation.

- Segmentation runs on the **CPU** (XNNPACK). The graphics card is what a game is
  usually short of, and the CPU path behaves the same on every machine.
- MediaPipe's Image Segmenter still needs **WebGL** for its last step (turning tensors
  into masks), even with the CPU delegate. A computer whose graphics driver Chromium
  blocklists cannot run it. Blur then fails to start, which fails closed (below).
- The frame is scaled to the model's 256 × 144 before segmenting, so the mask needs no
  upscaling on the graphics card. The compositor scales the mask up, draws the frame
  blurred at a quarter of its size and scaled back up, and draws the person over it
  through the mask.

### Assets, and the Content Security Policy

- The WebAssembly, its loader and the model are imported with Vite's `?url`, emitted
  into the renderer's build output, and served by the `app://renderer` protocol handler
  like every other renderer file. The handler gains two content types: `.wasm`
  (`application/wasm`) and `.tflite` (`application/octet-stream`). Nothing is fetched
  from any other host, and `connect-src` gains no origin.
- MediaPipe loads its loader script with `importScripts`, or in a module worker through
  a `self.import` hook. The worker sets that hook to a dynamic `import()` of the
  bundled loader, which `script-src 'self'` allows.
- **`script-src` gains `'wasm-unsafe-eval'`**, and nothing else. It allows
  `WebAssembly.compile` and `instantiate` on bytes the page already has. It does not
  allow `eval`, `new Function`, string timers or inline script, which `'unsafe-eval'`
  would. It is acceptable here because the renderer runs no remote code. Every script
  and every byte of WebAssembly it can obtain comes from its own bundle: `script-src`
  is still only `'self'`, and the network allowlist cancels requests to any origin the
  member has not joined. The renderer is sandboxed and context-isolated, so WebAssembly
  gives a script nothing JavaScript could not already do. `'unsafe-eval'` is still
  refused.

### Blur fails closed

The rule: while blur is on, no frame of the camera that the segmenter has not processed
reaches LiveKit. It is enforced at three layers:

1. **Structurally, in the worker.** The only writes to the generator are frames the
   compositor made from a mask of that same frame. Before the segmenter is ready, a
   frame is dropped. If segmentation throws, the worker reports the failure and closes
   the generator. A slow pipeline drops frames, since the processor keeps only the
   newest; it never passes one through.
2. **In the camera** (`livekit-camera.ts`). With blur on, only the generator's track is
   handed to `publishTrack` or `replaceTrack`. It is handed over only after the worker
   reports its first composited frame. The start rejects if the segmenter fails to load
   or is not ready within 15 seconds. When blur is turned on, every raw track already
   handed to LiveKit is disabled at once, before any await, so it sends black frames
   until the blurred track replaces it under the same publication. A start still in
   flight that would publish raw is overtaken and stops what it opened.
3. **While live.** The worker sends a heartbeat every second. An error, a worker
   crash, or no heartbeat for 5 seconds (the session's `Clock`) counts as failed: the
   camera turns off, and the device is released.

When blur fails, the camera does not start, or turns off. The voice panel says why in
plain words ("Background blur couldn’t start on this computer, so your camera stayed
off", or "Background blur stopped working, so your camera was turned off"). It offers **Turn off blur**, after
which the member turns the camera on again themselves. The self preview shows the
published track, so it shows exactly what others see, black frames included.

Turning blur off while live replaces the published track with the raw camera under the
same publication. Turning it on replaces it with the blurred one, black until then.
Viewers keep watching through both.

The rule is tested as a rule: a property test runs every order of blur on and off,
segmenter ready and failed, and camera on and off through the voice session, the
camera and a fake processor. After every step it checks that no raw track is live and
enabled in LiveKit while blur is on.

### Cost, resolution and frame rate

Measured in Electron 45 (Chromium 156), in the worker, on this repository's
development server (AMD EPYC 9354P, no GPU), with WebGL and canvases in software
(SwiftShader). This is the worst case: on a desktop with a graphics card the canvas work
moves to it. Medians (95th percentiles) per frame over 300 frames:

| Frame      | Model input           | Segment        | Composite      | Total  |
| ---------- | --------------------- | -------------- | -------------- | ------ |
| 640 × 360  | 256 × 144 (landscape) | 9.8 ms (12.5)  | 6.1 ms (8.4)   | ~16 ms |
| 960 × 540  | 256 × 144             | 11.5 ms (13.9) | 16.3 ms (19.1) | ~28 ms |
| 1280 × 720 | 256 × 144             | 12.8 ms (17.1) | 22.5 ms (27.3) | ~35 ms |
| 640 × 360  | 256 × 256 (square)    | 14.4 ms (17.6) | 6.4 ms (8.3)   | ~21 ms |

So, **with blur on, the camera is captured and published at 640 × 360 and 24 frames a
second**, simulcast in two layers (360p and 180p). That is about 16 ms of one core per
frame, roughly 0.4 of a core in this worst case. Without blur the camera keeps 720p30
and its three layers. Tuning camera quality for large rooms is a separate Phase 6 item.

### Saying when it cannot keep up

The worker's heartbeat carries how many frames it composited and how long they took.
When the mean time per frame exceeds the frame interval (41.7 ms at 24 frames a
second) for five heartbeats in a row, the camera's note says so calmly, as the share's
health note does ([ADR 0018](0018-the-voice-view-and-watching-several-streams.md)'s
warn-never-act rule): "Blur can't keep up on this computer, so your camera is choppy.
Turning blur off would help." Five heartbeats in a row under the interval take the note
down. The app never turns blur off by itself, since that would show the room.

### What the member chooses

On or off: **Blur my background** in Settings → Voice & Video, under the camera, and
in the camera's menu in the voice view's dock. It is stored in the main process as
`voice.cameraBlur` (settings version 10, off by default and for everyone migrated). A
strength setting and replacement images are out of scope.

## Consequences

- The installer grows by about 11.7 MB uncompressed (the WebAssembly, its loader, the
  model and the 137 KB task bundle), about 2.5 MB compressed.
- `'wasm-unsafe-eval'` is in the renderer's policy. A later feature may compile
  WebAssembly without a new decision, but only from its own bundle, since `script-src`
  and the network allowlist are unchanged.
- MediaPipe stays on 0.10.35 until 1.x can run without its metrics. Security fixes in
  1.x will need a look.
- Computers without usable WebGL cannot blur. They are told so, and the camera stays
  off until the member turns blur off.
- The development server and GitHub's runners have no GPU. The end-to-end test runs
  WebGL in software (`--enable-unsafe-swiftshader`, a test-only switch), so the real
  model, assets and CSP are exercised there, but real cameras and graphics drivers are
  not. It shows Chromium's fake camera a checkerboard, which has sharp edges and no
  person, and checks that the published picture loses them. Chromium's own moving test
  pattern would not do: the model takes its bright disc for part of a person at some
  angles. No Chromium switch reliably takes WebGL away from the worker
  (`--disable-3d-apis` leaves it), so a blur that cannot start is tested in the unit and
  property tests, not end to end.
- MediaPipe's timestamps are milliseconds that must fit 32 bits and always increase.
  The worker uses its own clock: the camera's timestamps overflow, and a first
  development run showed the fail-closed path working, as the second frame was refused
  and the camera turned off.
