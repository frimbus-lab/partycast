# 18. The voice view, and watching several streams

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

In 0.1.0 the main area of a server showed a "stage" only while the member
watched a screen share or a camera, and "Back to chat" stopped watching
everything. There was no view of the people in a voice channel, no cap on
what a viewer watched, no control over a share's sound, and no full screen.
An earlier prototype answered these with a voice view that people liked: a
grid of participant cards, streams tiled or focused over thumbnails, and
per-stream controls.

The media policy already says viewers subscribe explicitly, up to four
streams, and that a screen share has one layer, so watching it costs the
viewer its full bitrate: four at 20 Mbps is 80 Mbps down.

## Decision

- **The voice view is the main area while in voice.** Joining a channel, or
  watching a video, opens it on that server; "Back to chat", choosing a text
  channel, or opening one from a notification or the switcher returns to
  the chat. The voice panel's **Voice view** button opens it again. Where it
  shows is the navigation's to know (`Navigation.showVoice`), not the voice
  session's. The member list gives way to it.
- **People as cards** while no video is watched: picture or initials, a
  ring while LiveKit says they speak, their switches, and their camera in
  the card while it is on. Cameras shown in cards are subscribed while the
  card shows them, at the small layer adaptive streaming picks; they do not
  count against the cap.
- **Nothing is watched by itself.** A share or a camera is watched only when
  the viewer chooses it: LIVE or the camera mark in the sidebar, LIVE on a
  card, or "Also live" beside the streams.
- **At most four videos** (`MAX_WATCHED`), cameras and shares together. A
  fifth is refused, and the voice view says why until dismissed; the
  buttons that would add one say so too.
- **Watching subscribes; not watching unsubscribes.** A video is subscribed
  while an element shows it, so stopping, ending, or going back to chat
  calls `setSubscribed(false)`. The list of videos watched survives going
  back to chat, and they are subscribed again on return; LIVE pressed
  meanwhile shows them again. A video its member stops, or whose source
  ends, while they stay in the room leaves the list at once, with its focus
  and full screen; its sound is kept for the session.
- **A video that goes with its member waits for them.** A member whose
  connection LiveKit starts over leaves the room and joins again, so a
  video watched that disappears with its member stays in the list for a
  grace period (`WATCH_GRACE_MS`, 15 seconds: LiveKit's first five
  reconnect attempts come within 9, and joining again and publishing take a
  few more), its tile in place, with its focus, full screen and sound,
  saying "Waiting for the picture…". Published again by the same member,
  under any session, it is subscribed again by itself, since its element
  still shows it; another kind of video from them does not take its place.
  When the grace runs out it goes as an ended one does. A waiting video
  still counts against the four, and holds its place: to watch another
  instead, the viewer stops it, which ends it at once for good. The client
  cannot tell a member who left from one reconnecting (a full reconnect
  may even send LiveKit's client-initiated leave), so a member who leaves
  voice while sharing is waited for too. The viewer's own full reconnect,
  which LiveKit reports as everyone leaving and coming back, keeps the list
  without counting down; once connected again, what is still not published
  starts its grace afresh. LiveKit unwinds the others before it says it
  reconnects, and says it is connected before it sends the publications it
  held back, so departures are counted and the list settled a microtask
  later.
- **Layouts are CSS over one list of tiles**: one fills the stage, two sit
  side by side, three make a pyramid, four fill two rows; focused, one is
  large and the others are equal thumbnails beneath it. Narrow stages stack,
  ultrawide ones keep one row. Changing layout never moves a video to
  another element, which would restart its decoder. Escape unfocuses.
- **Each share's sound is its own, and muting is local.** A share's sound
  plays through the voice mix at its own gain (LiveKit's per-source volume),
  0 when muted, from 0% to 100%. The track stays subscribed while muted:
  about 128 kbps of Opus beside 8–20 Mbps of video, for an instant unmute.
  Deafening still silences it.
- **Native full screen per stream.** The tile, not the video, enters full
  screen, so its bar stays; `fullscreenchange` is the truth, so Escape or
  the window's own controls are followed. Entering focuses the stream, so
  leaving returns to the focus. A tile that unmounts in full screen leaves
  it. The main process grants the `fullscreen` permission to the app's own
  origin, a narrow hole in ADR 0008's default deny: a page can enter full
  screen only in answer to a click, and Escape always leaves.
- **A sharer sees their own share**, from the local track, silent and
  collapsible, in a column of its own so it covers nothing.
- **A strained downlink is warned about, never acted on.** Per-stream
  statistics come from each video's WebRTC stats every two seconds. With two
  or more videos, the view warns when they add up to more than 85% of the
  browser's estimate of the downlink, where it gives one, or lose more than
  2% of packets.

## Consequences

- The viewer's bandwidth is theirs to spend, and the cap bounds it.
- "Who is watching" needed something the server did not relay (tokens
  granted `canPublishData: false`); [ADR 0020](0020-who-is-watching-over-livekit-data-messages.md)
  adds it.
- The voice view's visual baselines come from a developer-only route
  (`#/dev/voice-view/…`) that renders the real view over a demo room of
  stills, since a real LiveKit session is not deterministic enough for
  screenshots. The LiveKit end-to-end suite covers the real path.
