# 36. The share picker stays open until the share is live

- **Status:** Accepted
- **Date:** 2026-12-02
- **Amends:** [ADR 0019](0019-the-share-picker.md) (the picker closes on Go live) and
  [ADR 0027](0027-one-applications-sound-from-a-capture-helper.md) (when the application
  sound's choice is forgotten)

## Context

The share picker answered the main process and closed as soon as the person pressed **Go
live**; the app's window then captured and published the share, and showed "Starting your
share…" and any failure in its voice panel, behind and away from where the person had just
acted (issue #19). Keeping the picker open needs a round trip the picker never had: the
app's window must tell the main process how the share went, and the main process the
picker. The app's window is untrusted ([ADR 0008](0008-desktop-security-baseline.md)): it
can open the picker but never answer it, and nothing here may widen the capture gate.

## Decision

### The picker's states

```
idle → listing → choosing → starting → live (closed)
                               │
                               └→ failed → listing → choosing   (choose again)
any → closed                    (Cancel, Escape, the window closed, the app's cancel,
                                 the main window gone or reloaded, the timeout)
```

- **Go live** opens the gate for the choice, as before, answers the app's `capture.pick`,
  and puts the picker in `starting`: a spinner, "Starting your share…" and Cancel. The
  window stays open.
- The app's window reports once, through a new bridge call, `capture.settled(result)`,
  with `{ ok: true }` or `{ ok: false, reason }`. The main process takes it from the main
  window alone and only while a share is `starting`; anything else answers `null` and
  changes nothing. `live` counts only once the gate answered the display-media request of
  this very choice (`CaptureGate.took`): a page cannot report live a share it never
  captured, and the legacy call's permission is no capture of the choice.
- **Live** closes the picker. **A failure** shows why and offers **Choose again** and
  Cancel; `settled` then resolves with what the person does: a new choice, or none.
  Choosing again lists the sources anew (the one that failed may be gone) and is a new
  choice in every respect: the chooser takes no choice for its first half second again,
  and Go live opens the gate afresh.
- The picker learns its progress on a new channel, `picker:progress`
  (`starting` / `live` / `failed(reason)`), sent to the picker window alone; choosing
  again is `picker:again`, answered for that window alone, and only after a failure.
- When the main process calls off a share that is starting (Cancel, Escape or closing
  the picker; the timeout) it tells the main window (`capture:abandoned`), which stops
  that share and takes down whatever it had captured or published by then.

### The gate is unchanged

- A choice still grants one `display-capture` permission and then one display-media
  answer, within 10 seconds ([ADR 0008](0008-desktop-security-baseline.md)); the
  application sound's choice can still be opened once, within 30 seconds, by the main
  window ([ADR 0027](0027-one-applications-sound-from-a-capture-helper.md)).
- **A failure forgets both** at once: while the picker shows why, nothing the person
  chose can be captured or heard. So do Cancel, the timeout and every other way the
  picker closes before live. Choosing again arms a new single grant; there is no other
  way to one.
- The renderer still names nothing: `settled` carries a result and nothing else, and a
  failure is a code from a closed set. The picker turns it into its own translated words;
  no text from the page reaches it.

### Failure reasons

What the app's window can tell apart, told honestly
([roadmap](../roadmap.md), Principle 5):

- `denied`: the capture threw `NotAllowedError` or `SecurityError`; the system refused it.
- `sourceGone`: it threw `NotFoundError`, `NotReadableError`, `AbortError` or
  `InvalidStateError`; the window chosen went away.
- `disconnected`: the voice connection dropped, or the member was removed, while it
  started. Choosing again cannot help, so the picker offers only Close.
- `full`: four others already shared when it was about to publish, or the server stopped
  allowing it while it published ([voice.md §5](../spec/voice.md)).
- `publish`: anything else publishing threw (LiveKit).

Every reason but `disconnected` offers Choose again.

- **One application's sound** failing is not a share failure: the sound starts after the
  picture is live, so the picker has already closed as live, and the voice panel says
  why, as ADR 0027 decided; the share goes on with its picture alone.
- **The voice panel** shows a failure only when the picker could not: it had closed
  (`settled` answered `null`), or it gave up waiting (`timeout`, its own message). The
  same failure is never reported in both windows. While the picker is open the panel
  keeps saying "Starting your share…".

### Closing by itself

- **On live**, and **after 30 seconds** without a report. Starting a share is a
  `getDisplayMedia()` call (a second or two even when a slow machine starts a 1080p60
  encoder) and a LiveKit publish, which LiveKit itself gives up on after 10 seconds for
  the server to accept the track and 15 seconds for a connection. 30 seconds is longer
  than any of those, so a working app always reports first, and short enough that a page
  that never reports cannot hold the picker over the window for long. The timeout calls
  the share off, so a share that went live unreported does not stay up unseen.
  Unpackaged builds let `PARTYCAST_SHARE_START_TIMEOUT_MS` shorten it, for the end-to-end
  tests; packaged builds ignore it, and it can never lengthen it.
- **When the main window goes**: its page crashing or navigating (a reload) cancels the
  pick, and the picker, modal over the main window, closes with it. Leaving voice
  cancels it too. The picker is never left on screen without the share it was for.
- **Cancel while starting** stops the share starting, not just the window: the main
  process forgets the choice, tells the main window, and the main window takes down what
  it captured or published.

### Accessibility

- A polite live region announces "Starting your share…"; a failure is an alert, and the
  focus moves to Choose again (or Close), which the reason describes
  (`aria-describedby`). While starting, the focus rests on Cancel, never on a button
  that went away. Escape cancels in every state.
- The spinner's turn lasts five times `--duration-panel`, so it stands still when motion
  is reduced.

## Consequences

- One more IPC round trip, and the picker window lives a few seconds longer. A page that
  never reports keeps it open for at most 30 seconds, and only after the person chose to
  share; it cannot make it show anything but the closed set of reasons.
- A share the main process called off may already have reached LiveKit for a moment:
  the main window takes it down as soon as it hears, as it already did for a share
  stopped while it published.
- The developer-only stream check reports to the picker like the voice panel does.
