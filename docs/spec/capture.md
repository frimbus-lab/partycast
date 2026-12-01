# Capture Helper Output

**Status:** Draft, version 1.
**Implementations:** [`crates/capture-sidecar/src/frame.rs`](../../crates/capture-sidecar/src/frame.rs)
writes it; [`apps/desktop/src/main/app-audio/frames.ts`](../../apps/desktop/src/main/app-audio/frames.ts)
reads it. Both are checked against
[`test-vectors/capture-v1.json`](test-vectors/capture-v1.json).

The capture helper (`partycast-capture`, [ADR 0027](../adr/0027-one-applications-sound-from-a-capture-helper.md))
captures one application's sound and streams it to the desktop app's main process. This
is internal to one installation: both ends ship together, so there is no negotiation.
The app treats the helper's output as untrusted input. The key words MUST, MUST NOT and
SHOULD are used as in RFC 2119.

## 1. Starting and stopping

```text
partycast-capture --window <handle> --app-pid <pid>
```

- `--window`: the window chosen in the app's own share picker, as the handle Electron's
  source id carries (`window:<handle>:<n>`), in decimal.
- `--app-pid`: the app's main process. The helper MUST refuse (`ownProcess`) a window
  whose process tree holds it: the target itself, or any process that started it,
  such as File Explorer.

The helper resolves the window's process (for a Store app's frame,
`ApplicationFrameHost.exe`, the process of its first child window owned by another
process) and captures that process and its children. Any other argument, a repeated
one, or a value that is not a plain decimal number is `badArguments`.

The helper stops, exiting 0, when its standard input reaches its end, which is how the
app asks it to stop and what happens when the app is gone. It also stops when its
standard output can no longer be written.

## 2. Frames

Standard output is a sequence of frames, nothing else. Each is an 8-byte header and a
payload; integers are little-endian.

| Offset | Size | Field                                    |
| ------ | ---- | ---------------------------------------- |
| 0      | 2    | `PC` (0x50 0x43)                         |
| 2      | 1    | Version: 1                               |
| 3      | 1    | Kind                                     |
| 4      | 4    | Payload length, at most 65,536 (64 KiB)  |
| 8      | n    | Payload                                  |

A reader MUST reject the stream at the first frame with another magic or version, an
unknown kind, a payload over the limit (judged from the header, before reading it) or a
payload of the wrong shape, and MUST NOT buffer more than one frame's worth of bytes.

| Kind | Name        | Payload                                                                  |
| ---- | ----------- | ------------------------------------------------------------------------ |
| 1    | `hello`     | u32 sample rate, u16 channels, u16 format, u32 process id: 12 bytes       |
| 2    | `audio`     | u64 position, u32 flags, then samples: at least 12 bytes                  |
| 3    | `heartbeat` | empty                                                                    |
| 4    | `failure`   | u16 code: 2 bytes                                                        |

**`hello`** comes first, once the capture runs. Version 1 has one format: 48,000 Hz,
2 channels, format 1 (signed 16-bit PCM, interleaved). A reader MUST reject any other.
The process id is the one captured, for the app's log.

**`audio`** carries whole sample frames (4 bytes each); a reader MUST reject a payload
whose samples are not. `position` counts sample frames since the capture began, on the
capture's clock: it moves past stretches where the application played nothing, so a
reader plays the gap as silence instead of pulling later sound earlier. Flags: 1, the
samples do not follow on from the previous frame's (a discontinuity Windows reported);
2, Windows marked them silent (they are zeros). Other bits are 0.

**`heartbeat`** is sent when nothing else was for half a second. A reader SHOULD treat
a helper that sends nothing for 3 seconds as stalled, and stop it.

**`failure`** is the last frame; the helper then exits 1 (2 for `badArguments`).

| Code | Name               | Meaning                                                        |
| ---- | ------------------ | -------------------------------------------------------------- |
| 1    | `unsupported`      | This system cannot capture one process's sound                 |
| 2    | `badArguments`     | The command line was not as §1 says                            |
| 3    | `windowNotFound`   | The window is gone, or belongs to no process                   |
| 4    | `ownProcess`       | The window's process tree holds the app                        |
| 5    | `accessDenied`     | Windows refused: an elevated or protected process              |
| 6    | `activationFailed` | Windows could not start the capture                            |
| 7    | `streamFailed`     | The capture stopped working while it ran                       |
| 8    | `targetExited`     | The application quit                                           |

A reader MUST reject an unknown code, and SHOULD treat a helper that exits without a
`failure` frame, or before its `hello`, as crashed.

## 3. Rate

The helper sends audio at the rate it is captured, in packets of about 10 ms. A reader
SHOULD stop a helper that sends audio faster than real time by more than a second, and
MUST bound what it queues for playback.
