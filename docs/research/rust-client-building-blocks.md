# Rust client building blocks: state on 2026-12-15

Research input for moving the PartyCast desktop client from Electron to Rust.
Every fact below was read on 2026-12-15 from the project's own repository,
crates.io, docs, release notes or issue tracker (sources at the end). Where a
point could not be confirmed it says "Not confirmed" and names what was
checked. This file states facts and the projects' own words; it makes no
recommendation.

## Summary

- **GPUI** moved out of the Zed repository on 2026-12-09 into
  `zed-industries/gpui`, and `gpui` 0.3.0 (Apache-2.0) was published to
  crates.io the same day. It is pre-1.0 and its release notes list many
  breaking changes. It has AccessKit adapters for macOS, Windows and Linux
  (X11 and Wayland). `surface()` for video is macOS and iOS only; there is no
  texture-import path on Windows or Linux, and a request for one (issue #14)
  is open.
- **LiveKit Rust SDK**: `livekit` 0.13.0, `libwebrtc` 0.5.0, `webrtc-sys`
  0.4.0, all Apache-2.0, released 2026-12-07. libwebrtc comes as a prebuilt
  archive (milestone pinned to m150) downloaded at build time. The README
  lists hardware H.264 only for VideoToolbox (macOS), NVENC and VAAPI
  (Linux). Windows hardware encode is not built in; issue #1725 (open) says
  so. `DesktopCapturer` exists for macOS, Windows and Linux (Wayland through
  the XDG portal). The crate does not build for `wasm32`: a maintainer wrote
  on 2026-11-14 that WASM "is no longer under development".
- **Zed** uses the LiveKit Rust SDK in production for calls and screen
  share, through a patched fork, with CPU frames, VP8 for screen share, and
  its own cpal audio path around libwebrtc's audio processing module.
- **Discord Phoenix** uses GPUI: Discord's CTO said so on X on 2026-11-04
  (see [`discord-phoenix.md`](discord-phoenix.md), which traces the primary
  posts; this file's own search found only secondary reports). A third-party
  reverse-engineering repository says it is a GPUI fork with Discord's own
  media engine (`libdiscord_media_core`), not LiveKit; that is unofficial.
  Zed has published nothing about Discord. See section 1.8.
- **Global hotkeys**: `global-hotkey` 0.11.0 lists "Linux (X11 Only)". The
  Wayland route is the XDG GlobalShortcuts portal (`ashpd` has a module).
- **Other UI toolkits**: Tauri 3 alpha ships `tauri-runtime-cef`
  (3.0.0-alpha.8, 2026-12-13); Verso is archived; Servo 0.9.0 has WebRTC
  behind a preference that defaults to false. Slint 1.19.1's royalty-free
  licence requires an attribution and is not offered for embedded use; its
  GPLv3 option applies to the whole combined product.

---

## 1. GPUI

### 1.1 Publication, licence, ownership

| Item             | Fact                                                                                                                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| crates.io        | `gpui` **0.3.0**, published 2026-12-09. Earlier: 0.2.2 (2025-10-22), 0.2.1, 0.2.0 (2025-10-09). 0.1.0 (2022, MIT) is yanked.                                                                                                                                                   |
| Companion crates | `gpui_platform` 0.3.0 and `gpui_renderer_wgpu` 0.3.0 (2026-12-09), `gpui-macros` 0.3.0. `gpui-pre` 0.3.16 (2026-12-07) is a separate snapshot crate.                                                                                                                           |
| Licence          | **Apache-2.0** (crates.io metadata for 0.3.0; README: "GPUI is free, open source, and licensed under Apache-2.0"). Bundled fonts carry their own licences; the SVG example art is CC BY-SA 3.0. GitHub reports the repo licence as `NOASSERTION` because of those mixed files. |
| Repository       | `zed-industries/gpui` (6,959 stars, last push 2026-12-15). `crates/gpui` is gone from `zed-industries/zed` (contents API returned 404). Zed's own `Cargo.toml` takes gpui from `git = "https://github.com/zed-industries/gpui"` at a pinned rev, not from crates.io.           |
| Maintainer       | Zed Industries. Blog, 2026-12-09, Nathan Sobo: "Zed maintains GPUI's core and keeps merge rights." and "I don't want Zed to be the only steward of GPUI forever ... We have started talking with companies that are adopting GPUI about sharing that responsibility."          |
| Cadence          | 0.2.0 to 0.2.2 in Oct 2025, then 0.3.0 in Dec 2026 (no stable release between per crates.io). Release runbook `RELEASING.md` exists; shader-artifact releases are cut on CI.                                                                                                   |
| Zed app licence  | Not GPUI: `crates/livekit_client` in Zed declares `GPL-3.0-or-later` (read in its `Cargo.toml`). The Zed repository reports `NOASSERTION`.                                                                                                                                     |

### 1.2 Stability promises

Own words (README, 2026-12-15): "GPUI is pre-1.0 and evolves actively
alongside Zed and Delta, so releases can include breaking API changes." and
"GPUI makes no guarantees about a minimum supported Rust version (MSRV) and
tracks the latest stable release".

Versioning page: "Before 1.0, Cargo treats different nonzero minor versions
as incompatible. For example, 0.2 in Cargo.toml allows 0.2.x patches but not
0.3.0." `gpui` now declares `links = "gpui"`, so a build with two copies
fails. The "Unreleased" release notes on gpui.rs already list breaking
changes after 0.3.0, among them: AccessKit re-export 0.24 to 0.25, the
`screen-capture` feature and APIs **removed** ("Move screen capture into
your app using a platform API or capture library", #401), `App` now owns the
menu bar, `BackgroundExecutor::scoped` removed (#482), screenshot APIs return
`gpui::BgraImage`, `WindowParams::bounds` replaced by `window_bounds`.
GitHub shows 283 open issues on `zed-industries/gpui` (count read via API).

### 1.3 Platforms

| Platform             | Status (from gpui.rs platform pages and README)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows              | Win32 window, Direct3D 11, DirectWrite. Docs mention both `x86_64-pc-windows-msvc` and `aarch64-pc-windows-msvc` hosts. "Use a GPU and driver that support Direct3D 11." A native `--release` build needs the Windows SDK's `fxc.exe`. "Test your app on the oldest Windows version you plan to support": no minimum stated.                                                                                                                                                                                                                             |
| macOS                | Metal. "Its shader build targets macOS 12.0 (Monterey), but that setting doesn't establish the minimum macOS version for a standalone GPUI release." Full Xcode needed to build.                                                                                                                                                                                                                                                                                                                                                                         |
| Linux (X11, Wayland) | Features `wayland` and `x11` on `gpui_platform`; "Neither is enabled by default." Renderer needs "a compatible Vulkan or OpenGL adapter" (wgpu). "With both backends enabled, GPUI selects Wayland when WAYLAND_DISPLAY is set and nonempty ... If the selected display is unreachable, GPUI does not retry with the other backend." "Use a Wayland compositor that supports xdg-shell. Features such as fractional scaling need additional protocols that not all compositors support." No minimum distro. Native file dialogs need xdg-desktop-portal. |
| Web / WASM           | "GPUI apps run in the browser as WebAssembly. Use a browser with WebGPU or WebGL2 support." Multithreaded builds need cross-origin isolation (COOP/COEP). Delta runs in the browser on it (Zed blog).                                                                                                                                                                                                                                                                                                                                                    |
| iOS                  | README: "(with experimental iOS support)". Workspace has `gpui_platform_ios`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Android              | Not confirmed. The workspace crate list has `gpui_platform_{apple,ios,linux,macos,web,windows}` and no Android crate; the README and platform pages do not mention Android.                                                                                                                                                                                                                                                                                                                                                                              |

### 1.4 Accessibility

gpui.rs "Accessibility" page: "GPUI exposes this information to the operating
system through AccessKit." and "GPUI provides AccessKit adapters for macOS
native accessibility, Windows UI Automation, and Linux AT-SPI. The Linux
adapter is wired into both the Wayland and X11 backends. Which roles, states,
and actions a user can access depends on the platform and the assistive
tool." The page also says "Test on each desktop platform you ship to" with
VoiceOver, Narrator or Orca. Controls need `.id()`, `.role(Role::..)`,
`.aria_label()`, `.on_a11y_action()`; "A role doesn't add keyboard behavior or
manage focus for you." Custom elements expose text runs and selection through
`Element::a11y_synthetic_children`. Runnable `a11y` example in the repo.

Limits seen: GPUI issue #85 "Windows: Screen reader accessibility missing
completely" (JAWS and NVDA, filed against Zed) was closed on 2026-12-09.
Whether text inputs are fully readable in NVDA/Orca/VoiceOver was not
tested here (Not confirmed). A press report says Zed's documentation calls its
accessible mode experimental; `zed.dev/docs/accessibility` returned 404 on
2026-12-15, so that claim is not confirmed.

### 1.5 Text: IME, selection, rich text, images

- **IME**: `EntityInputHandler` / `InputHandler` (marked text, replace text,
  bounds for the candidate window) in `crates/gpui/src/input.rs`; `input`
  example; macOS and iOS text-input code exists. Open IME issues on the
  tracker (all open on 2026-12-15): #218 "Windows: no way to cancel an
  active IME composition when an input loses focus", #124 "X11: IME
  permanently breaks after XIMClientError (no reconnect)", #165 "IME
  candidate window is misplaced relative to the composition text", #186
  Option-only keybindings with a Chinese IME, #109 menu bar regression with
  Japanese IME on macOS. Wayland text-input-v3: Not confirmed.
- **Text selection in non-editor text**: no selectable-text API found. A code
  search of the repo for `selectable` returned no results. The `input`
  example ("Text input and selection") implements selection for its own
  editor element. gpui-component has its own text view (below).
- **Rich text / markdown**: the core has styled text runs and text layout
  examples (`text`, `text_layout`, `text_wrapper`); no markdown renderer in
  the GPUI repo. gpui-component 1.0.0 advertises "Native Markdown and HTML
  rendering, syntax highlighting, and built-in charts" and a code editor with
  Tree-sitter highlighting (README).
- **Images / GIF**: `img` element; default `image` feature enables bmp, dds,
  exr, ff, gif, hdr, ico, jpeg, png, pnm, qoi, tga, tiff, webp; `gif_viewer`
  and `image_gallery` examples; SVG via resvg; `Application::with_image_decoder`
  lets an app replace the decoder (release notes).

### 1.6 Video frames

- `gpui::surface(...)` takes a `SurfaceSource`, whose only variant is a
  CoreVideo `CVPixelBuffer`, and the function exists under
  `cfg(any(target_os = "macos", target_os = "ios"))` (`elements/surface.rs`).
- Zed's remote video view (`crates/livekit_client/src/remote_video_track_view.rs`)
  uses `gpui::surface(frame)` on macOS and `gpui::img(frame).size_full()` on
  other platforms, calling `window.drop_image(frame)` for the previous
  frames: i.e. CPU frames uploaded as images each frame.
- Issue #14 "Support compositing externally-rendered GPU content into a gpui
  window" (open, 2026-12-08): "The only way I know of today is to render on
  the GPU, read the pixels back, and show them as a `RenderImage`." A
  comment (2026-12-10) reports: "`SurfaceSource` is CoreVideo-only, and Metal
  accepts only 420 biplanar YUV. The wgpu renderer builds a `surfaces`
  pipeline but skips `PrimitiveBatch::Surfaces`. D3D11's `draw_surfaces`
  draws nothing." The commenter offered to implement it.
- A `canvas` element and custom shader example exist; a `native_view`
  example embeds a macOS `WKWebView`. Custom GPU paths on Windows (D3D11)
  and Linux (wgpu) are separate backends, so one shader is not shared.

### 1.7 Testing

gpui.rs "Testing": `#[gpui::test]`, `TestAppContext` (entities, async,
`run_until_parked`), `VisualTestContext` (windows and rendered elements),
`simulate_click`, `simulate_keystrokes`, `simulate_input`. Own words: "These
helpers simulate input inside GPUI. They don't exercise native input or
screen-reader integration." Needs the `test-support` feature. Release notes
mention `#[gpui::property_test]` and headless rendering returning `BgraImage`;
the workspace has a `gpui_visual_tests` crate. Not confirmed: whether visual
tests produce screenshot comparisons usable in CI without a GPU.

### 1.8 Ecosystem and production users

| Item                                                      | Fact                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gpui-component` (longbridge, repo `longbridge/gpui-kit`) | **1.0.0**, 2026-12-14, Apache-2.0, pins `gpui = "=0.3.0"`. Weekly releases: 0.11.0 (11-23), 0.12.0 (11-30), 0.13.0 (12-07), 1.0.0 (12-14). 22,954 stars, 57 open issues. README: AccessKit roles/names/states "built into the interaction layer and covered by tests", headless UI integration testing, virtual lists, data tables, markdown/HTML, charts, WebAssembly, themes.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Zed                                                       | Editor, v1.32.0 on 2026-12-09.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Delta (delta.dev)                                         | Zed Industries' product, desktop and browser (WASM), beta ("Replace PRs with Delta, now in public beta", 2026-09-16 per blog list). Built on GPUI.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Others                                                    | gpui.rs links "Awesome GPUI" (`zed-industries/awesome-gpui`); the catalog page renders client-side and could not be read here. A Koharu maintainer commented in issue #14 that they are "considering GPUI".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Discord Phoenix                                           | The GPUI link is **not** in Zed's post (read in full; no mention of Discord) and I found no Discord blog post (blog index fetched; not conclusive). Secondary: daily.dev summary of an InfoQ item says "CTO Stanislav Vishnevskiy confirmed it's GPUI, not Tauri"; the third-party reverse-engineering repo `7ucg/re-discord-phoenix-rust` says "Its UI runs on a fork of Zed's GPUI framework" on "wgpu 30, Vulkan or GLES, Wayland and X11, HDR, zero-copy video", media "with BoringSSL in `libdiscord_media_core.so`", "CEF helpers only when needed". Early access began 2026-12-10 for Nitro (Tom's Hardware). The primary posts, including the CTO's 2026-11-04 announcement naming GPUI, are traced in [`discord-phoenix.md`](discord-phoenix.md); treat the reverse-engineering repo's details as unofficial. |

---

## 2. LiveKit Rust SDK

### 2.1 Versions, licence, cadence

| Crate             | Version (date)      | Notes                                                                    |
| ----------------- | ------------------- | ------------------------------------------------------------------------ |
| `livekit`         | 0.13.0 (2026-12-07) | Apache-2.0. Default feature `native`.                                    |
| `libwebrtc`       | 0.5.0 (2026-12-07)  | Safe bindings. Has a `web/` implementation for `wasm32` (see section 7). |
| `webrtc-sys`      | 0.4.0 (2026-12-07)  | Unsafe C++ bindings; 0.3.54 (11-13), 0.3.55 (11-18).                     |
| `livekit-capture` | 0.3.3               | "Developer Preview mode and not ready for production use."               |
| `livekit-ffi`     | 0.18.0              | Powers other-language SDKs.                                              |

Maintainer: LiveKit, Inc. Repository `livekit/rust-sdks`: Apache-2.0, 526
stars, 251 open issues, last push 2026-12-15. Release cadence in the last
month: several crate releases per week.

### 2.2 What the README lists (own words, 2026-12-15)

`[x]` Receiving tracks, Publishing tracks, Data channels, Simulcast, "SVC
codecs (AV1/VP9)", Dynacast. **`[ ] Adaptive Streaming`** (unchecked).
"Hardware video enc/dec": `[x]` "H.264, H.265 using VideoToolbox
(MacOS/iOS)"; `[x]` "H.264, H.265, AV1 on NVidia discrete GPUs (Linux)";
`[x]` "H.264, H.265 on AMD CPUs & GPUs (Linux)"; `[x]` "H.264, H.265, AV1 on
NVidia Jetson (Linux)". Platforms: Windows, MacOS, Linux, iOS, Android.

### 2.3 Capability matrix for a screen-share-first desktop app

| Need                                       | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Audio device capture/playback              | `PlatformAudio` (livekit crate, built on libwebrtc's Audio Device Module): enumerate recording/playout devices, select by ID, `rtc_source()` to publish. Alternative used by Zed: cpal plus manual `NativeAudioSource`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| AEC / NS / AGC                             | libwebrtc APM exposed as `libwebrtc::native::apm::AudioProcessingModule` with `echo_canceller_enabled`, `noise_suppression_enabled`, `gain_controller2` (AGC2 adaptive digital). Own words (`platform_audio/processing.rs`): "Desktop (macOS, Windows, Linux): Hardware processing is not available. WebRTC's software Audio Processing Module (APM) is always used." Zed's `playback.rs` drives the APM itself (render and capture streams). Open issue #1495 "APM: early caller speech attenuated with render reference but no echo".                                                                                                                                                                                                             |
| Screen / window capture                    | `libwebrtc::desktop_capturer::DesktopCapturer`, compiled for macOS, Windows, Linux. Source types `Screen`, `Window`, plus `Generic` on macOS and Linux. Options: cursor on/off; macOS ScreenCaptureKit system picker enabled by default ("`get_source_list` returns an empty vector" when the system picker is used). Callback delivers a `DesktopFrame` with the captured image data. Thumbnails for a custom picker: Not confirmed (API not read in full).                                                                                                                                                                                                                                                                                        |
| Wayland / PipeWire                         | libwebrtc is built with `rtc_use_pipewire=true` and `rtc_use_x11=true` (`build_linux.sh`). "On Wayland, libwebrtc uses GDBus to communicate with the XDG Desktop Portal. GDBus requires a GLib event loop to be running": feature `glib-main-loop`. Open #1730: the capturer "requests a transient token", so the portal dialog shows on every capture start. Open #1770: weak `pw_*` stubs in prebuilt `libwebrtc.a` shadow `libpipewire` and crash apps that also use the `pipewire` crate.                                                                                                                                                                                                                                                       |
| Camera capture                             | None in `livekit`. The `local_video` example uses `nokhwa` (V4L, MSMF, AVFoundation backends) and pushes frames into `NativeVideoSource`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Frame input types                          | `NativeVideoSource::new(resolution, is_screencast)`; `capture_frame` takes I420, I420A, I422, I444, I010, NV12, ARGB/BGRA/ABGR/RGBA buffers; `capture_dmabuf_frame` (Linux dmabuf NV12); macOS `CVPixelBufferRef` native buffer; `capture_encoded_frame` for pre-encoded access units (passthrough, with `take_keyframe_request` and `take_rate_control_request`). No D3D11/D3D12 texture import found in `video_frame.rs` (Not found).                                                                                                                                                                                                                                                                                                             |
| H.264 hardware encode, per platform        | **macOS**: VideoToolbox (README). **Linux**: NVENC (needs CUDA at build time; `build.rs` prints "cuda.h not found; building without hardware accelerated video codec support for NVidia GPUs"), VAAPI (`LIVEKIT_PREFERRED_HW_ENCODER` = `nvenc` or `vaapi`), Jetson. **Windows**: none built. In `webrtc-sys/build.rs` the Windows branch has its VAAPI source lines commented out. Open #1725 (2026-11-22): "`build.rs` builds the NVIDIA encoder and decoder only for Linux, so Windows apps get software H.264/H.265 even with an NVIDIA GPU." Searches of the repo tree found no AMF, Quick Sync (QSV) or Media Foundation encoder code. Software: libwebrtc is built with `rtc_use_h264=true`, `ffmpeg_branding="Chrome"`, libvpx VP9, libaom. |
| Hardware decode                            | VideoToolbox (macOS); NVDEC (Linux, NVIDIA); open #1728: "NVDEC: every frame is delivered one frame late, and errors don't fall back to software". No D3D11VA/DXVA decode found. Decoded frames reach Rust as CPU buffers through `NativeVideoStream`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Simulcast                                  | `TrackPublishOptions { simulcast, simulcast_layers: Option<Vec<VideoPreset>>, video_codec, video_encoding { max_bitrate, max_framerate }, scalability_mode, fec, video_encoder, degradation_preference, source, .. }`. Default simulcast presets are computed per resolution. Open #1559: no simulcast for pre-encoded video ("there is no way to tag a frame with a simulcast layer / rid").                                                                                                                                                                                                                                                                                                                                                       |
| Bitrate / fps / degradation / content hint | `video_encoding.max_bitrate` and `max_framerate` per publish. `degradation_preference: Option<DegradationPreference>`; default by source: camera `MaintainFramerate`, screen share `MaintainResolution`, else `Balanced`. `is_screencast` flag on the source. Content hint: PR #1542 "libwebrtc: expose the video track content hint" is open (2026-10-22). FlexFEC publishing (PR #1424, merged 2026-12-07).                                                                                                                                                                                                                                                                                                                                       |
| Dynacast / adaptive stream                 | Dynacast: checked in README. Adaptive streaming: unchecked. Remote publications expose `set_subscribed`, `set_enabled`, `set_video_quality`, `update_video_dimensions(TrackDimension)`, so an app can drive layer selection by hand.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Data                                       | Data channels, data streams, data tracks, RPC crates (`livekit-data-stream`, `livekit-datatrack`, `livekit-rpc`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| E2EE                                       | `livekit/src/room/e2ee` (key provider, manager, data-track E2EE) on libwebrtc's frame cryptor. Interop with the JS client's E2EE: Not confirmed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

### 2.4 How libwebrtc is obtained

`webrtc-sys-build` downloads
`https://github.com/livekit/rust-sdks/releases/download/<WEBRTC_TAG>/webrtc-<platform>.zip`
at build time; current `WEBRTC_TAG = "webrtc-a6e4448"` (release dated
2026-12-02). Override with `LK_CUSTOM_WEBRTC`. Source pin
(`webrtc-sys/libwebrtc/.gclient`): `https://github.com/webrtc-sdk/webrtc.git@m150_release`
(WebRTC milestone **150**), with LiveKit patches (`add_licenses`,
`external_audio_source`, `ssl_verify_callback_with_native_handle`, and PipeWire
and desktop-capture compile fixes).

Archive sizes on the `webrtc-a6e4448` release (zip): win-x64 109 MB, win-arm64
107 MB, mac-arm64 259 MB, mac-x64 218 MB, linux-x64 148 MB, linux-arm64
164 MB (iOS 213 MB, Android 152 to 155 MB). Final binary size: Not confirmed.

Build prerequisites (README): on Linux "`webrtc-sys` compiles against the
hermetic libc++ shipped inside the libwebrtc artifact, which tracks LLVM trunk
and needs clang 21 or later. Ubuntu 24's clang is 18"; consumers must copy the
repo's `.cargo/config.toml` `rustflags` or linking may fail. The Windows
archives are x64 and arm64; macOS x64 and arm64.

Licence obligations: the SDK is Apache-2.0 (LICENSE and NOTICE read). The
licence texts inside the prebuilt archive (libwebrtc BSD-style, bundled
ffmpeg, libvpx, libaom, abseil, BoringSSL, openh264) were not inspected
(Not confirmed; I did not download 100+ MB archives). The build bundles H.264
(`rtc_use_h264=true`); patent-licence implications were not assessed.

### 2.5 Production desktop users

- **Zed** (confirmed from `zed-industries/zed` `Cargo.toml` and
  `crates/livekit_client`): depends on `livekit 0.7.32`, `libwebrtc 0.3.26`,
  `webrtc-sys 0.3.23`, patched by `[patch.crates-io]` to a Zed fork
  (`zed-industries/livekit-rust-sdks`, rev `fbda05e...`), i.e. well behind
  0.13.0 / 0.5.0. The crate is `GPL-3.0-or-later`. It uses `cpal` 0.18.2 and
  `rodio` for audio with the libwebrtc APM; screen capture through
  `zed-scap` (Linux, Windows) and ScreenCaptureKit (macOS); Wayland capture
  has its own path (`start_wayland_desktop_capture`; `NV12Buffer` frames into `NativeVideoSource`, a PipeWire timeout constant);
  publishes screen share with `VideoCodec::VP8`. On `windows-gnu` and FreeBSD
  the LiveKit dependencies are replaced by a stub.
- LiveKit's own Python, Node and Unity SDKs embed `livekit` + libwebrtc via
  `livekit-ffi` (its README). The `rust-dev-client` example app uses egui and
  wgpu.
- Issue reports show other users shipping screen share on the SDK or its FFI:
  a .NET app on Windows (#1277), a native helper publishing NVENC/AMF
  pre-encoded H.264 through the C++ SDK (#1559). Names not given.

### 2.6 Open issues that would affect a screen-share-first app

| Issue                                                                                                                   | State (2026-12-15)                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| #1725 NVENC/NVDEC only built on Linux                                                                                   | Open; Windows gets software H.264/H.265.                                                                 |
| #1277 Windows: each video `publish_track` retains ~40 MB until Room close                                               | Open since 2026-07-23; reproduced on `livekit-ffi/v0.12.81` (2026-09-24) with a 1080p screencast source. |
| #1694 Windows, VP8: thread priority mismatch causes frame-rate stalls under CPU contention                              | Open (2026-11-17).                                                                                       |
| #1818 Camera-first connections stay near 1 Mbps for ~20 s when the initial probe is lost                                | Open; "a screen share published later gets no new seed"; 4 of 21 local runs slow.                        |
| #1775 H264 `x-google-start-bitrate` munging causes BUNDLE payload-type collision                                        | Open; maintainer points to #1774 (`set_bitrate` API).                                                    |
| #1559 / #1764 pre-encoded: no simulcast layers; a PreEncoded sender keeps a full libvpx encoder (about 135 MB at 1080p) | Open.                                                                                                    |
| #1730, #1770 Wayland portal token, PipeWire stub symbols                                                                | Open.                                                                                                    |
| #1728, #1428 NVDEC one frame late; NVENC PLI count                                                                      | Open.                                                                                                    |

---

## 3. Alternatives for media in Rust (fallback list)

| Option                                                         | Version (date), licence                                                                                                                                                                                                                                                                       | Can it be a LiveKit client?                                                                                                                                                                                                                                                 | 1080p60 hardware-encoded share?                                                                                                                                                                               |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `webrtc-rs` (`webrtc` crate)                                   | 0.21.4 (2026-12-14), Apache-2.0. README: "originally inspired by and largely rewriting the Pion stack"; async layer over a Sans-I/O core (`rtc`, "95%+ W3C API compliance").                                                                                                                  | Media layer only. LiveKit signalling is a separate protocol (the `livekit-signaling` 0.4.1 crate is described as "Internal LiveKit signalling client, blind to the transport backend"). Interop with the LiveKit SFU through `webrtc-rs`: Not confirmed (no example found). | No encoders in the crate; the app supplies encoded frames. No hardware path of its own.                                                                                                                       |
| `str0m`                                                        | 0.26.0 (2026-11-22), MIT. "A Sans I/O WebRTC implementation in Rust"; project status: developed for "str0m as a server SFU".                                                                                                                                                                  | Same as above: media/ICE/DTLS/SRTP only. Not confirmed with LiveKit.                                                                                                                                                                                                        | Frame-level API takes already-encoded frames ("All codecs such as h264, vp8, vp9 and opus outputs what we call Frames"); no capture or encode.                                                                |
| GStreamer `webrtcbin` and `gst-plugin-webrtc` (gst-plugins-rs) | `gst-plugin-webrtc` 0.15.4 (2026-09-22), MPL-2.0; `gstreamer` crate 0.25.4. README: "to build `livekitwebrtcsink` and `livekitwebrtcsrc` you will need to enable the `livekit` feature" (confirmed: `livekit_signaller` module, deps `livekit-api`, `livekit-protocol`, `livekit-signaling`). | **Yes**: `livekitwebrtcsink` / `livekitwebrtcsrc` talk to a LiveKit server. Simulcast through the element: Not confirmed.                                                                                                                                                   | Hardware-encoder elements come from other GStreamer plugin sets and were not checked here. `livekit-capture` (above) also has a `source-gstreamer` feature feeding encoded access units into the LiveKit SDK. |
| Google libwebrtc directly                                      | Whether Google offers prebuilt binaries: Not confirmed (not checked). The practical Rust binding is LiveKit's `libwebrtc` + `webrtc-sys` (section 2); a Zed fork also exists.                                                                                                                 | n/a                                                                                                                                                                                                                                                                         | See section 2.                                                                                                                                                                                                |

---

## 4. Capture, audio and desktop-integration crates

### 4.1 Screen capture

| Crate                                               | Version (date), licence                                                                                     | Platforms and API                                                                                                                                                                                                                                              | Frames                                                                         |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `scap` (helmerapp)                                  | 0.0.8 (2025-08-04), MIT; repo last pushed 2025-08-05                                                        | macOS ScreenCaptureKit, Windows Graphics Capture, Linux PipeWire. Lists/filters targets, permission checks.                                                                                                                                                    | CPU (`Vec<u8>`: BGRA, BGRx, RGB, YUV variants).                                |
| `zed-scap`                                          | 0.3.0 (2026-12-09), MIT; Zed fork (branch `zed-patches`)                                                    | Same. Zed uses `scap` rev `b5c86ec` via git in `Cargo.toml`. GPUI's README says upstream `scap` still depends on `windows-capture` 1.x.                                                                                                                        | CPU.                                                                           |
| `xcap`                                              | 0.10.1 (2026-12-12), Apache-2.0                                                                             | "Linux (X11, Wayland), MacOS, and Windows (>=Windows 8.1)". Screenshots plus video recording "(WIP)". Table: screen recording X11 ✅, Wayland "⛔" ("Feature available, but not fully supported in some special scenarios"), window recording "🛠️" everywhere. | `FrameReceiver` of frames; pixel type Not confirmed.                           |
| `windows-capture`                                   | 2.0.1 (2026-08-08), MIT                                                                                     | Windows Graphics Capture and DXGI Desktop Duplication; own "hardware-accelerated video encoder"; picker (`GraphicsCapturePicker`).                                                                                                                             | GPU texture access: Not confirmed (frame API not read).                        |
| `screencapturekit`                                  | 12.0.2 (2026-12-10), MIT OR Apache-2.0                                                                      | macOS 12.3+; system audio and microphone (macOS 13.0+/15.0+); content-sharing picker (14.0+); window/app capture.                                                                                                                                              | "Real-time, zero-copy frame delivery via `IOSurface` / Metal".                 |
| `objc2-screen-capture-kit`                          | 0.3.2 (2025-10-04)                                                                                          | Raw ScreenCaptureKit bindings; used by Zed's `screen_capture` crate.                                                                                                                                                                                           | `CMSampleBuffer`.                                                              |
| `ashpd`                                             | 0.14.3 (2026-11-21), MIT                                                                                    | XDG portals over zbus; repo has `screencast`, `global_shortcuts`, `notification`, `background`, `inhibit`, `remote_desktop` desktop modules.                                                                                                                   | Returns a PipeWire node; frames via `pipewire` crate 0.10.1 (2026-08-19, MIT). |
| `lamco-wayland` / `lamco-portal` / `lamco-pipewire` | 0.13.1 / 0.6.1 / 0.11.1, all 2026-12-15; MIT OR Apache-2.0 (crates.io); about 2,000 to 6,000 downloads each | "Rust libraries for Wayland screen capture, XDG Portal integration, and video processing."                                                                                                                                                                     | Not confirmed (GPU vs CPU). New and little used.                               |
| libwebrtc `DesktopCapturer`                         | section 2.3                                                                                                 | macOS, Windows, Linux (X11, Wayland portal).                                                                                                                                                                                                                   | CPU.                                                                           |

### 4.2 Audio

| Item                           | Fact                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cpal`                         | 0.18.2 (2026-08-16), Apache-2.0. Backends: WASAPI/ASIO (Windows 10), CoreAudio (macOS 14.2, "loopback recording requires 14.6+"), ALSA with optional JACK, PipeWire (0.3.53), PulseAudio; Android AAudio; WASM. Own list: enumerate devices, build input/output streams.                                                                                                                                                |
| `rodio`                        | 0.23.0 (2026-10-11), playback; used by Zed.                                                                                                                                                                                                                                                                                                                                                                             |
| Per-application audio, Windows | `wasapi` 0.28.0 (2026-11-28, MIT, HEnquist): README example `record_application` ("Records audio from a single application") needs Rust 1.88; this is WASAPI process loopback. Several 2026 Windows recorders on GitHub use "WASAPI Process Loopback" from Rust.                                                                                                                                                        |
| Per-application audio, macOS   | `cidre` 0.30.1 (2026-11-13, MIT) has `core_audio::tap_description` (`CATapDescription`, "a mix of all of the specified processes output audio") and `hardware_tapping`. `screencapturekit` 12.0.2 captures audio with window/app streams (needs macOS 13+). cpal's README sets macOS 14.2 as the CoreAudio minimum and says "loopback recording requires 14.6+"; whether cpal's loopback is per-process: Not confirmed. |
| Per-application audio, Linux   | `pipewire` crate 0.10.1 exists; a ready per-application capture crate was not found (Not confirmed; PipeWire per-node capture not verified).                                                                                                                                                                                                                                                                            |

### 4.3 Cameras, hotkeys, tray, notifications, keychain

| Item                        | Version (date), licence                                                                                                                                                                                                                                               | Facts                                                                                                                                                                                                                                                                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nokhwa`                    | 0.10.11 (2026-05-15), Apache-2.0                                                                                                                                                                                                                                      | Backends: Video4Linux, MSMF (Windows), AVFoundation, OpenCV ("May be bugged"). Used by LiveKit's example from a git rev. No release since May 2026.                                                                                                                                                                                                |
| `global-hotkey`             | 0.11.0 (2026-12-03), Apache-2.0 OR MIT                                                                                                                                                                                                                                | "Platforms-supported: Windows, macOS, Linux (X11 Only)". Needs an event loop on the creating thread. Wayland: use the XDG GlobalShortcuts portal ("These shortcuts are activated regardless of the focused state of the application window", portal docs, interface version 2) through `ashpd`. Compositor coverage of that portal: Not confirmed. |
| `tray-icon`                 | 0.28.0 (2026-12-03), MIT OR Apache-2.0                                                                                                                                                                                                                                | Windows, macOS, "Linux (AppIndicator or KSNI)". Needs an event loop; on macOS the main thread. `muda` 0.22.2 (menus).                                                                                                                                                                                                                              |
| `notify-rust`               | 4.19.0 (2026-11-08), MIT OR Apache-2.0                                                                                                                                                                                                                                | "The main audience ... Linux/BSD ... XDG". macOS via two backends (one preview). Windows toast: `tauri-winrt-notification` 0.8.1 (2026-07-17); `notify-rust` Windows support not read (Not confirmed).                                                                                                                                             |
| `keyring`                   | 4.2.0 (2026-08-29), MIT OR Apache-2.0                                                                                                                                                                                                                                 | Now a wrapper: API in `keyring-core` 1.1.0, stores in separate crates: `apple-native-keyring-store` 1.0.3, `windows-native-keyring-store` 1.1.0, `dbus-secret-service-keyring-store` 1.1.0, `zbus-secret-service-keyring-store` 1.0.1. Default `v1` feature keeps the old API on Mac, Windows and \*nix.                                           |
| Deep links, single instance | `single-instance` 0.3.3 last published 2021-12-16. Maintained alternatives are Tauri plugins (`tauri-plugin-single-instance` 2.5.5, `tauri-plugin-deep-link` 2.6.3, 2026-10-28) which assume Tauri. A standalone crate for deep links and single instance: Not found. |

### 4.4 Auto-update and packaging

| Tool             | Version (date), licence                | Facts                                                                                                                                                                                                                                               |
| ---------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `self_update`    | 1.4.0 (2026-12-12), MIT                | Backends GitHub, GitLab, Gitea, Gitee, S3, or a manifest on a static server. Replaces the running binary from a release archive. Installer-based updates: not its job.                                                                              |
| `cargo-packager` | 0.11.8 (2025-11-27), Apache-2.0 OR MIT | Own list: macOS DMG and `.app`; Linux `.deb`, AppImage, Pacman; Windows NSIS `.exe` and MSI (WiX). Updater crate `cargo-packager-updater` 0.2.3 (2025-07-21). Maintainer: CrabNebula. Repo pushed 2026-12-15 but last crates.io release 2025-11-27. |
| `cargo-dist`     | 0.34.0 (2026-11-02), MIT OR Apache-2.0 | Tarballs and installers (shell and PowerShell installer scripts are named in the README; other installer types not checked). No NSIS, dmg or AppImage mentioned in the README.                                                                      |
| `velopack`       | Rust crate 1.2.161 (2026-10-17), MIT   | "Installation and auto-update framework", Windows, macOS, Linux, delta packages; Rust listed as "Ready" in its docs. Installer formats per OS not read (Not confirmed).                                                                             |
| `cargo-wix`      | 0.3.9 (2025-03-13), MIT/Apache-2.0     | MSI via WiX.                                                                                                                                                                                                                                        |
| `cargo-bundle`   | 0.12.0 (2026-09-20), MIT OR Apache-2.0 | macOS `.app`, deb and similar; not read in detail.                                                                                                                                                                                                  |

---

## 5. Other Rust UI options compared with GPUI

### 5.1 Tauri 2 and its engines

- **Tauri 2**: `tauri` 2.13.1 (2026-12-13), Apache-2.0 (GitHub licence field), default runtime
  `tauri-runtime-wry` 2.14.0 on the system webview (the UI stays HTML/TS).
- **Tauri CEF**: `tauri-runtime-cef` **3.0.0-alpha.8** (2026-12-13) in the
  Tauri v3 alpha line (`tauri-v3.0.0-alpha.7` released 2026-12-13). Release
  notes for 3.0.0-alpha.0: runtime chosen with `.runtime(...)`, either
  `tauri_runtime_wry::Wry` or `tauri_runtime_cef::Cef`; CEF-specific
  extension traits exist. Built on `tauri-apps/cef-rs` (latest tag
  `cef-v158.1.1+158.0.7`, 2026-12-12). Open CEF issues at 2026-12-15 include
  #16644 access violation at exit on Windows, #16708 menu accelerators never
  fire on Linux, #16481 errors on macOS 12.7, #16203 WebGPU on Linux only
  offers SwiftShader, #16702 bundler copies DLLs CEF >= 152 no longer
  ships. No dedicated announcement blog post was found.
- **Verso**: repository `versotile-org/verso` is archived (pushed 2025-10-08).
  README: "Verso is currently no longer maintained ... the Verso web browser
  project was unable to keep pace with these updates due to limited manpower
  and funding."
- **Servo**: crate `servo` 0.9.0 (2026-12-10); GitHub release v0.9.0
  2026-12-11, MPL-2.0. In `components/config/prefs.rs` the defaults are
  `dom_webrtc_enabled: false` and `dom_webgpu_enabled: false`. Whether
  `livekit-client` works in Servo: Not confirmed.
- The UI language stays TypeScript unless paired with a Rust web framework
  compiled to WASM: Leptos 0.8.23 (2026-12-04), Yew 0.23.0 (2026-03-10),
  Dioxus web.

### 5.2 Dioxus, Slint, Iced, egui, Makepad, Freya, Xilem, Floem

| Toolkit         | Version (date), licence                                                                                                                                   | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dioxus          | GitHub v0.7.12 (2026-12-10) while crates.io `dioxus` max stable reads 0.7.10 (2026-11-27); 0.8.0-alpha.4 (2026-11-27). Apache-2.0 (GitHub licence field). | Default desktop renderer is a webview (HTML/CSS). Native renderer Blitz: `blitz` 0.2.1 (2026-12-09), GitHub v0.3.0-beta.6 (2026-11-27). Blitz README: "currently in a **beta** state ... usable for making apps if you are an early adopter and willing to live on the bleeding edge"; lists "Accessibility using AccessKit"; has a `wgpu_texture` example; uses winit, accesskit, muda. Dioxus README calls the WGPU renderer "experimental". |
| Slint           | 1.19.1 (2026-11-24). Triple licence: Royalty-free, GPLv3, Commercial.                                                                                     | "Slint follows a stable 1.x API." Accessibility feature `accessibility` (AccessKit via winit backend); open a11y bugs #15532, #15505, #14819. `wgpu_texture` and `servo` examples in the repo. Testing: `i-slint-backend-testing` 1.19.1, `system-testing`. Text selection and rich text: open #11701 (cursor point API), #2723 (rich text editor). Licence below.                                                                             |
| Iced            | 0.14.0 (2025-12-07), MIT. README: "Iced is currently experimental software."                                                                              | No release for a year at read time (master active). Accessibility: open #552 "Implement accessibility support" (no AccessKit yet). IME: preedit support exists; open #3525, #3189, #2843. Text selection issues #36, #3552 open. 0.14 notes: "Headless mode testing", "First-class end-to-end testing" (`iced_test` 0.14.0), time travel debugging. Custom wgpu `shader` widget.                                                               |
| egui            | 0.38.1 (2026-12-15), Apache-2.0 (GitHub licence field).                                                                                                   | Immediate mode. README: "Accessibility via AccessKit", "Label text selection". IME issues open (#9308, #8813, #3532). Testing: `egui_kittest` 0.38.1. Custom wgpu paint callbacks (`egui-wgpu`). LiveKit's `rust-dev-client` and example use it.                                                                                                                                                                                               |
| Makepad         | `makepad-widgets` 1.0.0 (2025-05-13), MIT.                                                                                                                | Native and web; Android, iOS. Accessibility: issue #196 closed 2026-11-23 by the maintainers: "we have decided not to take it forward"; a contributor reported in 2025 that label text selection is not possible. IME: Linux input issues closed 2026-09-28.                                                                                                                                                                                   |
| Freya           | 0.5.4 stable (2026-12-13); 0.6.0-alpha.5. MIT.                                                                                                            | Skia renderer; text selection and editors; `freya-testing` 0.5.4 (headless); an `a11y_id` focus API (AccessKit use itself: Not confirmed). Video: Not confirmed.                                                                                                                                                                                                                                                                               |
| Xilem / Masonry | 0.5.0 (2026-12-03), Apache-2.0.                                                                                                                           | README: "An experimental Rust architecture for reactive UI"; "AccessKit for plugging into accessibility APIs"; `masonry_testing` 0.5.0. MSRV 1.100. Text editing widget: open issue #388 "first-in-class text editing widget" (2024).                                                                                                                                                                                                          |
| Floem           | 0.2.0 (2024-11-14), MIT.                                                                                                                                  | No release in 13 months; open #8 AccessKit support; X11 IME issue #1093.                                                                                                                                                                                                                                                                                                                                                                       |

### 5.3 Slint licence for an Apache-2.0 open-source desktop app

From `LICENSE.md` and `FAQ.md` (read 2026-12-15). Choose any of three licences:

1. **Royalty-free**: "Permits use in proprietary desktop, mobile, and web
   applications at no cost. Use in embedded systems is excluded." Conditions:
   show the `AboutSlint` widget in an About screen reachable from the top
   menu (or the splash screen), **or** display the Slint attribution badge on
   a public web page where binaries are downloaded. Limits: no distribution of
   Slint alone; no embedded systems; "no distribution of Application that
   exposes the APIs, in part or in total, of the Software". FAQ: "the user may
   choose to use MIT-license for their application, which can be forked ...
   If the forked application also uses Slint, then the person forking ... can
   choose to use Slint under any one of the licenses".
2. **GPLv3**: free for open-source apps; "your own files can stay MIT or
   Apache-2.0", but the combined product is conveyed under GPLv3 terms.
3. Commercial.

This repository's `LICENSE` file header is Apache License 2.0.

### 5.4 Comparison table

"Not confirmed" means I did not find primary evidence. A11y = screen reader
support through AccessKit unless noted.

|                              | GPUI 0.3.0                                      | Tauri 2 (wry) | Tauri 3 alpha (CEF)            | Dioxus 0.7 (webview) | Dioxus Native (Blitz beta) | Slint 1.19            | Iced 0.14               | egui 0.38           | Makepad 1.0           | Freya 0.5/0.6         | Xilem 0.5         | Floem 0.2       |
| ---------------------------- | ----------------------------------------------- | ------------- | ------------------------------ | -------------------- | -------------------------- | --------------------- | ----------------------- | ------------------- | --------------------- | --------------------- | ----------------- | --------------- |
| Maturity (own words)         | pre-1.0, breaking changes                       | stable 2.x    | alpha                          | 0.7 stable           | "beta"                     | stable 1.x            | "experimental software" | stable-ish 0.x      | 1.0 (2025-05)         | 0.5 stable, 0.6 alpha | "experimental"    | 0.2 (2024)      |
| Accessibility                | AccessKit, mac/Win/Linux                        | browser       | browser (Chromium)             | browser              | AccessKit                  | AccessKit (open bugs) | none (#552)             | AccessKit           | none, declined (#196) | `a11y_id` API         | AccessKit         | open request    |
| IME                          | handler API; open Win/X11 bugs                  | browser       | browser                        | browser              | Not confirmed              | Not confirmed         | present, open bugs      | open bugs           | closed Linux bugs     | Not confirmed         | Not confirmed     | open X11 issues |
| Text selection (static text) | not found in core                               | browser       | browser                        | browser              | Not confirmed              | open issues           | open issues             | labels selectable   | no (2025 report)      | editors yes           | Not confirmed     | Not confirmed   |
| Video surface                | `surface` macOS only; `img` elsewhere; #14 open | `<video>`     | `<video>`, GPU limits (#16203) | `<video>`            | wgpu texture example       | wgpu texture example  | wgpu shader widget      | wgpu paint callback | Not confirmed         | Not confirmed         | Not confirmed     | Not confirmed   |
| Theming                      | code-defined; gpui-component themes             | CSS           | CSS                            | CSS                  | CSS (subset)               | style/palette         | styles                  | visuals             | live design           | themes                | properties        | styles          |
| Testing                      | `TestAppContext`, `VisualTestContext`           | webdriver     | webdriver                      | webdriver            | Not confirmed              | testing backend       | `iced_test`             | `egui_kittest`      | Not confirmed         | `freya-testing`       | `masonry_testing` | Not confirmed   |
| UI language                  | Rust                                            | TypeScript    | TypeScript                     | Rust to webview      | Rust                       | `.slint` + Rust       | Rust                    | Rust                | Rust + DSL            | Rust                  | Rust              | Rust            |

Webdriver cells reflect Tauri's documented WebDriver support in general and
were not re-checked here (Not confirmed).

---

## 6. Background blur without a browser

| Item                   | Fact                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ort` (ONNX Runtime)   | 2.0.0-rc.15 (2026-10-19), Apache-2.0 (repo). Still a release candidate.                                                                                                                                                                                                                                                                                                                                                                        |
| `tract`                | `tract-onnx` 0.23.11 (2026-11-27), Sonos; pure Rust inference. GitHub licence field `NOASSERTION` (dual-licence file); crates.io licence not read.                                                                                                                                                                                                                                                                                             |
| `candle`               | `candle-core` 0.11.1 (2026-10-31), Hugging Face, Apache-2.0.                                                                                                                                                                                                                                                                                                                                                                                   |
| LiteRT / TFLite        | `litert` 0.2.1 (2026-04-18); `tflite` 0.9.8 last published 2024-06-24; `tflitec` 0.7.0 (2025-07-29).                                                                                                                                                                                                                                                                                                                                           |
| MediaPipe C API        | `google-ai-edge/mediapipe` v1.4.0 (2026-12-11), Apache-2.0. The repo has `mediapipe/tasks/c/vision/image_segmenter` (C header and implementation). A Rust binding for it: none found (`mediapipe-rs` not on crates.io).                                                                                                                                                                                                                        |
| MediaPipe selfie model | Docs list "SelfieSegmenter" in 256x256 square and 144x256 landscape float16 variants, each with a model card. A search result reports the model card (dated 2021-02-16) names Apache License 2.0 as the licence; I could not extract text from the PDF myself, so this is Not confirmed first-hand. Qualcomm's re-export carries a separate licence ("AI-HUB-MODELS-LICENSE").                                                                 |
| LiveKit processors     | `@livekit/track-processors` (`livekit/track-processors-js`, Apache-2.0, pushed 2026-12-08): browser `BackgroundProcessor` with modes `background-blur` and `virtual-background`. No native Rust blur or segmentation processor found in `livekit/rust-sdks` (tree and code search for blur/segment/processor). The SDK has an `imgproc` crate (MIT OR Apache-2.0; YUV conversion) and `NativeVideoSource` accepts frames you process yourself. |

---

## 7. The browser watch page in Rust (WebAssembly)

- **LiveKit Rust SDK on `wasm32-unknown-unknown`: not supported.** `livekit`
  has `#[cfg(not(target_arch = "wasm32"))]` gates, and `libwebrtc` has a
  `src/web` module with `wasm-bindgen`, `js-sys`, `web-sys` dependencies, so
  wasm scaffolding exists in the source. But in issue #1145 "Run Livekit/WebRTC
  on Rust WASM Client" a maintainer (ladvoc) wrote on 2026-11-14: "WASM was
  once considered, but is no longer under development at this time." Issue
  #800 "State of building for WASM" is closed. No wasm32 job appears in four CI
  workflows read (`ci.yml`, `builds.yml`, `tests.yml`,
  `feature-combinations-curated.yml`; grep for "wasm" found none). The `livekit-signaling` transport is pluggable (`livekit-net`
  "Pluggable, host-providable network transport for LiveKit signalling") but
  its native backend is tokio-tungstenite.
- **`web-sys`**: 0.3.107 (2026-10-30). It exposes `RtcPeerConnection` (offer,
  answer, ICE candidate methods) and the rest of the browser WebRTC surface,
  gated behind Cargo features per type. Some newer WebRTC APIs need
  `--cfg=web_sys_unstable_apis`; which ones were not checked.
- **A Rust LiveKit client for the browser**: none found. Searches of
  crates.io (`livekit-wasm`, `livekit-client-wasm`) and GitHub returned
  nothing. The route that exists is calling the JavaScript `livekit-client`
  (v2.26.3, 2026-12-08, Apache-2.0) through `wasm-bindgen` imports (that is a
  hand-written binding: no maintained binding crate found).

---

## 8. Sharing Rust between desktop and a future mobile app

- **UniFFI** (Mozilla): `uniffi` 0.33.0 (2026-11-25), MPL-2.0. README: used
  "extensively by Mozilla in Firefox mobile and desktop"; "We consider it
  ready for production use, but UniFFI is a long way from a 1.0 release with
  lots of internal work still going on." Kotlin, Swift, Python, Ruby
  built in; third-party C#, Go, Kotlin Multiplatform (Gobley), Zig.
- **Crux** (Red Badger): `crux_core` 0.20.0 (2026-08-07), Apache-2.0. README:
  "Crux is pre-1.0 and under active development. It is production-ready".
  Core compiled to native libraries for iOS and Android (BoltFFI bindings),
  and to Wasm; the core "must remain side-effect-free".
- **LiveKit on mobile**: Swift SDK `client-sdk-swift` 2.21.0 (2026-12-07);
  Kotlin/Android `client-sdk-android` v2.32.0 (2026-12-09); Flutter
  v2.15.0 (2026-12-04); components-swift 0.1.7 and components-android v2.4.2.
  All Apache-2.0. These ship their own WebRTC stacks.
- **Rust SDK on iOS/Android**: README lists iOS and Android under "Supported
  Platforms"; `builds.yml` compiles `aarch64-apple-ios`, `aarch64-apple-ios-sim`,
  `aarch64-linux-android`, `armv7-linux-androideabi`, `x86_64-linux-android`;
  libwebrtc archives exist for ios-device-arm64, ios-simulator-arm64 and the
  three Android ABIs; a `mobile` example (iOS and Android) is in the repo.
- LiveKit itself uses UniFFI: `livekit-ffi` has a `core-modules` feature
  "exposed purely over UniFFI: access tokens, log forwarding, data tracks and
  data streams v2. Used by the SDKs that already ship their own WebRTC stack"
  (Swift, Android, Flutter); workflows publish a Swift xcframework, Android
  and Dart packages. The `room-apis` surface (full `livekit` + libwebrtc) is
  used by Python, Node and Unity.
- UI toolkits' own mobile claims: Dioxus 0.7 offers Android and iOS targets
  (README), GPUI has experimental iOS only, Slint targets Android and iOS
  (README), Makepad lists iOS and Android toolchains.

---

## What could not be confirmed

- Whether Phoenix uses LiveKit (reverse-engineering repo says no). Discord's
  own statement about GPUI and the announcement date were not found by this
  file's search; [`discord-phoenix.md`](discord-phoenix.md) has them.
- Contents of the libwebrtc archive licence files and H.264 patent position.
- Final application size when linking the prebuilt libwebrtc.
- Whether `DesktopCapturer` can supply thumbnails for a share picker.
- GPUI: Wayland text-input (IME), screen-reader quality in text inputs,
  Android support, usable non-editor text selection.
- Global-shortcuts portal coverage across compositors.
- Per-application audio capture on Linux through a ready crate.
- `windows-capture` GPU texture access; `lamco-*` frame types; Velopack
  installer formats; `cargo-bundle` details.
- Servo with `livekit-client`; Tauri WebDriver testing details.
- UI toolkit cells marked "Not confirmed" in the table in 5.4.
- MediaPipe selfie model licence from the model card itself.

---

## Sources

All read on 2026-12-15.

| Source                                                                                                                                                                                                                                                                                                                                                                                                                                    | Publisher                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| https://crates.io/api/v1/crates/{gpui, gpui_platform, gpui-component, livekit, libwebrtc, webrtc-sys, ...} (version lists, licences, dates for every crate named above)                                                                                                                                                                                                                                                                   | crates.io                                   |
| https://github.com/zed-industries/gpui (README, `crates/gpui/Cargo.toml`, `elements/surface.rs`, `examples/`, `docs/`, `RELEASING.md`, issues #14, #85, #124, #165, #186, #218, #249)                                                                                                                                                                                                                                                     | Zed Industries                              |
| https://gpui.rs/docs/ (accessibility, testing, versioning, platforms/{linux,windows,macos,web}, reference/release-notes, reference/migrations), https://gpui.rs/community                                                                                                                                                                                                                                                                 | Zed Industries                              |
| https://zed.dev/blog/gpui-own-repository (2026-12-09)                                                                                                                                                                                                                                                                                                                                                                                     | Zed Industries                              |
| https://github.com/zed-industries/zed (`Cargo.toml`, `crates/livekit_client`, `crates/screen_capture`)                                                                                                                                                                                                                                                                                                                                    | Zed Industries                              |
| https://github.com/longbridge/gpui-kit (README, releases)                                                                                                                                                                                                                                                                                                                                                                                 | Longbridge                                  |
| https://github.com/livekit/rust-sdks (README, `libwebrtc/`, `webrtc-sys/`, `livekit/src`, `livekit-capture`, `livekit-ffi`, `.github/workflows`, releases `webrtc-a6e4448` and others, issues #800, #1145, #1277, #1428, #1495, #1542, #1559, #1694, #1725, #1728, #1730, #1764, #1770, #1775, #1818)                                                                                                                                     | LiveKit                                     |
| https://github.com/livekit/{client-sdk-swift, client-sdk-android, client-sdk-flutter, client-sdk-js, track-processors-js}                                                                                                                                                                                                                                                                                                                 | LiveKit                                     |
| https://github.com/webrtc-rs/webrtc, https://github.com/algesten/str0m                                                                                                                                                                                                                                                                                                                                                                    | webrtc-rs; Martin Algesten                  |
| https://github.com/GStreamer/gst-plugins-rs (`net/webrtc/README.md`, `Cargo.toml`)                                                                                                                                                                                                                                                                                                                                                        | GStreamer project                           |
| https://github.com/{helmerapp/scap, zed-industries/scap, nashaofu/xcap, NiiightmareXD/windows-capture, doom-fish/screencapturekit-rs, bilelmoussaoui/ashpd, lamco-admin/lamco-wayland, RustAudio/cpal, HEnquist/wasapi-rs, yury/cidre, l1npengtul/nokhwa, tauri-apps/global-hotkey, tauri-apps/tray-icon, hoodie/notify-rust, open-source-cooperative/keyring-rs} (READMEs)                                                               | respective maintainers                      |
| https://github.com/{jaemk/self_update, crabnebula-dev/cargo-packager, axodotdev/cargo-dist, velopack/velopack, volks73/cargo-wix, burtonageo/cargo-bundle}, https://docs.velopack.io/                                                                                                                                                                                                                                                     | respective maintainers                      |
| https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.GlobalShortcuts.html                                                                                                                                                                                                                                                                                                                                         | Flatpak / xdg-desktop-portal                |
| https://github.com/tauri-apps/tauri (release `tauri-v3.0.0-alpha.7`, issues #16203, #16481, #16644, #16702, #16708), https://github.com/tauri-apps/cef-rs                                                                                                                                                                                                                                                                                 | Tauri                                       |
| https://github.com/versotile-org/verso, https://github.com/servo/servo (`components/config/prefs.rs`)                                                                                                                                                                                                                                                                                                                                     | Verso; Servo project                        |
| https://github.com/DioxusLabs/{dioxus, blitz}, https://github.com/slint-ui/slint (`LICENSE.md`, `FAQ.md`, `LICENSES/LicenseRef-Slint-Royalty-free-2.0.md`, issues), https://github.com/iced-rs/iced (README, 0.14.0 notes, issues), https://github.com/emilk/egui, https://github.com/makepad/makepad (issue #196), https://github.com/freya-rs/freya, https://github.com/linebender/xilem (v0.5.0 notes), https://github.com/lapce/floem | respective maintainers                      |
| https://github.com/pykeio/ort, https://github.com/sonos/tract, https://github.com/huggingface/candle, https://github.com/google-ai-edge/mediapipe, https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter                                                                                                                                                                                                                  | respective maintainers; Google              |
| https://github.com/mozilla/uniffi-rs, https://github.com/redbadger/crux                                                                                                                                                                                                                                                                                                                                                                   | Mozilla; Red Badger                         |
| https://docs.rs/web-sys/latest/web_sys/struct.RtcPeerConnection.html                                                                                                                                                                                                                                                                                                                                                                      | docs.rs                                     |
| https://www.tomshardware.com/software/applications/discord-rebuilt-using-rust-... (Phoenix early access, 2026-12-10 tweet embedded)                                                                                                                                                                                                                                                                                                       | Tom's Hardware                              |
| https://daily.dev/posts/discord-rewrites-desktop-and-mobile-clients-in-rust-using-zed-s-gpu-accelerated-rendering-framework-ftcwike9x (InfoQ summary)                                                                                                                                                                                                                                                                                     | daily.dev (relaying InfoQ)                  |
| https://github.com/7ucg/re-discord-phoenix-rust (README)                                                                                                                                                                                                                                                                                                                                                                                  | third-party reverse engineering, unofficial |
| https://discord.com/blog (index)                                                                                                                                                                                                                                                                                                                                                                                                          | Discord                                     |
