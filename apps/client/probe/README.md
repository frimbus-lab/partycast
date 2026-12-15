# PartyCast media probe

A command-line program that measures how well the LiveKit Rust SDK, as it is,
shares, watches and carries voice on a real computer, and how much processor,
memory and graphics card the Electron client uses doing the same. Its numbers
decide whether PartyCast must write its own Windows encoder before the Rust
client can replace Electron (phase R0 of `docs/research/rust-client-plan.md`).

Every command prints one line of JSON a second, then a summary on the console,
and writes `probe-<command>-<time>.json` in the current folder. Ctrl+C ends a
run early and still writes the report.

## 1. Get the probe

1. Open the pull request on GitHub, then **Checks**, then the **Client preview**
   run, and scroll to **Artifacts**.
2. Download `partycast-media-probe-windows-x64` (and `-macos-arm64` or
   `-linux-x64` for the other computers). Each is a zip holding one program.
3. Unzip it into a folder of its own, such as `C:\probe`. Windows may warn that
   the program is unrecognised, since it is not signed: choose **More info**,
   then **Run anyway**. On macOS run `xattr -d com.apple.quarantine
   partycast-media-probe` and allow **Screen Recording** for the terminal; on
   Linux run `chmod +x partycast-media-probe`.

Run it from a terminal (PowerShell on Windows): `.\partycast-media-probe.exe
--help` lists the commands. Builds are kept 14 days.

## 2. Start a LiveKit server on the desktop

1. Download `livekit_1.13.11_windows_amd64.zip` from
   <https://github.com/livekit/livekit/releases/tag/v1.13.11> and unzip it.
2. Find the desktop's address on the home network: `ipconfig`, the IPv4 address,
   such as `192.168.1.20`.
3. In PowerShell as administrator, let the other computer in (home network only):

   ```powershell
   New-NetFirewallRule -DisplayName "LiveKit probe TCP" -Direction Inbound -Protocol TCP -LocalPort 7880,7881 -Profile Private -Action Allow
   New-NetFirewallRule -DisplayName "LiveKit probe UDP" -Direction Inbound -Protocol UDP -LocalPort 7882 -Profile Private -Action Allow
   ```

   7880 is signalling, 7881 media over TCP, 7882 media over UDP. If the server's
   start-up lines name another UDP port or range, open that instead. Remove the
   rules afterwards with `Remove-NetFirewallRule -DisplayName "LiveKit probe*"`.
4. Start it and leave it running: `.\livekit-server.exe --dev --bind 0.0.0.0`.
   Without `--bind` it listens only on the desktop itself.

The probe signs its own tokens with the development key `--dev` accepts, so no
token is needed. (A real server needs `--token-file <file>`; the probe never
takes a token on the command line and never prints one.) Every command takes
`--url ws://192.168.1.20:7880` and `--room probe` (the default room).

## 3. Share on the desktop

Run each for 60 seconds while the notebook watches (step 4), first with the
desktop idle and then with a game running full screen:

```powershell
.\partycast-media-probe.exe share --url ws://192.168.1.20:7880 --bitrate 8000000
.\partycast-media-probe.exe share --url ws://192.168.1.20:7880 --bitrate 12000000
.\partycast-media-probe.exe share --url ws://192.168.1.20:7880 --bitrate 20000000
```

This captures the primary screen and sends it the way the Electron client does:
H.264, one layer, at most 1920×1080 at 60 frames a second, keeping the frame
rate when something must give. Also worth one run each:

- `--source pattern`: a generated moving picture instead of the screen, to see
  the encoder's cost without the capture's.
- `--encoder software` or `--encoder hardware`: which encoder the SDK prefers.
- `--codec vp8`, `vp9` or `av1`: for comparison with H.264.

## 4. Watch on the notebook

```powershell
.\partycast-media-probe.exe watch --url ws://192.168.1.20:7880 --seconds 60
```

It subscribes to every video in the room, up to `--max 4`, decodes each frame
and drops it; no window opens. For two to four streams, start more `share`
commands, from either computer or with `--source pattern`.

## 5. Voice between the two

On both computers at once, with headphones on one of them to hear echo
cancellation at work:

```powershell
.\partycast-media-probe.exe voice --url ws://192.168.1.20:7880 --seconds 120
```

It publishes the default microphone with echo cancellation, noise suppression
and gain control, and plays the other side on the default output. Talk in turn,
then both at once. If it cannot open the audio devices, it says so and fails.

## 6. The Electron client, measured the same way

With PartyCast (the Electron client) doing the same thing (sharing at each
preset, watching one to four streams, in voice), run alongside it:

```powershell
.\partycast-media-probe.exe measure --process PartyCast --seconds 60
```

It adds up every process named `PartyCast` and their children (renderers, the
GPU process) once a second. Run it once with PartyCast idle, too.

## 7. Send back

Every `probe-*.json` from each computer, and in a few words: which computer ran
what, which game, and the graphics card if the report's `system.gpus` is empty.

## What the numbers mean

Each metric is reported per second, then as its median and its 5th and 95th
percentile over the run. Processor percentages count one core as 100.

| Metric                                                                  | Meaning                                                                                                                        |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `encoder_implementation`                                                | The encoder libwebrtc chose. `NVENC`, `VideoToolbox` or `VAAPI` is the graphics card; `OpenH264` or `libvpx` is the processor. |
| `decoder_implementation`                                                | The same for decoding; `FFmpeg` and `libvpx` are the processor.                                                                |
| `power_efficient_encoder` / `_decoder`                                  | Whether libwebrtc considers that codec hardware-backed.                                                                        |
| `frames_captured_per_second`                                            | Frames the capture handed to the share.                                                                                        |
| `frames_encoded_per_second`                                             | Frames the encoder produced; below the capture rate means frames were dropped before encoding.                                 |
| `encode_ms_per_frame` / `decode_ms_per_frame`                           | Average time to encode or decode one frame.                                                                                    |
| `sent_bitrate_bps` / `received_bitrate_bps`                             | Bits per second actually sent or received.                                                                                     |
| `target_bitrate_bps`                                                    | What the bandwidth estimate allowed the encoder.                                                                               |
| `quality_limitation_reason`                                             | `cpu` or `bandwidth` when the encoder held back, else `none`.                                                                  |
| `key_frames_per_second`, `key_frames_total`                             | Full pictures sent; many mean the viewer kept asking to recover.                                                               |
| `frames_decoded_per_second`, `frames_dropped_per_second`                | Frames decoded, and frames the receiver threw away.                                                                            |
| `frames_delivered_per_second`                                           | Decoded frames that reached the program.                                                                                       |
| `jitter_buffer_ms_per_frame`                                            | How long frames waited before decoding: part of the delay a viewer sees.                                                       |
| `freezes_per_second`                                                    | Visible stalls in the received video.                                                                                          |
| `packets_sent_per_second`, `packets_received_per_second`, `audio_level` | Voice traffic each way, and loudness from 0 to 1.                                                                              |
| `cpu_percent`, `cpu_share_percent`                                      | Processor use; the second divides by all cores, as Task Manager does.                                                          |
| `memory_bytes`                                                          | Resident memory; summed over several processes it counts shared memory more than once, so compare like with like.              |
| `gpu_percent`, `system_gpuN_percent`                                    | Graphics card use by these processes, and in total, where the system reports it.                                               |
| `system_cpu_percent`                                                    | The whole computer's processor use.                                                                                            |
