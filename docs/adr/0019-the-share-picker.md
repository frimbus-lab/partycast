# 19. The share picker: source, sound and quality

- **Status:** Accepted
- **Date:** 2026-11-29
- **Amended by:** [ADR 0027](0027-one-applications-sound-from-a-capture-helper.md) (the sound column),
  [ADR 0036](0036-the-picker-stays-open-until-the-share-is-live.md) (the picker stays open
  after Go live until the share is live, or shows why it failed)

## Context

ADR 0008 keeps screen capture behind the main process's own picker window:
the app can ask to share, never choose. In 0.1.0 that picker was a list of
screens and windows with one audio checkbox, and the stream quality was
chosen afterwards, in the voice panel. People found it hard to read. An
earlier prototype's dialog chose the source, the sound and the quality in
one place.

## Decision

- **One dialog, three columns**, still the main process's window: the
  source (Windows and Screens tabs with counts, over a grid of previews with
  each window's application icon), the sound, and the stream quality; a
  footer sums the choice up ("Hades II · 8 Mbps · 1080p60") beside Cancel and
  **Go live**. Only a source the picker listed may be chosen, once.
- **No Games tab.** Electron's window sources carry a title and an icon, not
  the process, so nothing tells a game from another window reliably; a
  guess from titles would misfile windows. Games are windows, and the
  source column says so.
- **Sound: the whole system's, or none.** "Full system sound" is offered
  where Electron captures it (Windows) and the server allows it, and shown
  disabled with the reason elsewhere. "Only <application>" needs a native
  process-loopback helper and is left for later (issue #16).
- **Quality presets are real encoder settings.** Balanced, High and Maximum
  are 8, 12 and 20 Mbps, each Full HD at 60 frames a second, which is what
  0.1.0 sent; the preset sets the capture's size and frame rate and the
  encoder's `maxBitrate` and `maxFramerate`. Each shows what it uploads an
  hour. The bitrate can still change while live, from the voice panel.
- **The last preset is remembered** in this device's settings
  (`voice.shareQuality`, settings version 7), written by the main process
  when a share is chosen.

## Consequences

- The picker window is larger (1120×720), and stacks its columns when
  narrow.
- Choosing a quality is part of going live, so a share starts at the
  preset the sharer meant.
