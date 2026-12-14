# 38. Watching a screen share in a browser

- **Status:** Accepted
- **Date:** 2026-12-07
- **Amends:** [`roadmap.md`](../roadmap.md), which listed "a browser guest
  client" after 1.0: a watch-only part of it comes first
- **Amended:** 2026-12-07, before release (0.5.0): guests give no name and are
  hidden in LiveKit; everyone sees a count of viewers instead (the owner's
  decision; "Nobody's name" below)

## Context

The owner asked, on 2026-12-07, that a member sharing a screen can invite
people to watch it in a browser, with no install and no account (issue #85).
Only the sharer needs the client. Guests are anonymous: whoever holds the
link. They must see and hear the share and nothing else of the community:
not the voice channel, its other members, their cameras or microphones, its
chat, or other shares.

Media flows through LiveKit (ADR 0006, ADR 0012). Inside one LiveKit room the
server cannot choose what a participant receives. LiveKit 1.13.11 lets a
participant with `canSubscribe` subscribe to any track of the room by its id;
`pkg/rtc/room.go`, `Room.UpdateSubscriptions`, calls
`participant.SubscribeToTrack` for every track id a client asks for, and
`pkg/rtc/subscriptionmanager.go` refuses only when the subscriber lacks the
grant altogether:

```go
func (m *SubscriptionManager) subscribe(sub *mediaTrackSubscription) error {
	sub.logger.Debugw("executing subscribe")

	if !m.params.Participant.CanSubscribe() {
		return ErrNoSubscribePermission
	}
```

The server-side `RoomService.UpdateSubscriptions` (`pkg/service/roommanager.go`)
goes through the same `Room.UpdateSubscriptions`, so it cannot make a guest
receive one track when the guest may not subscribe, and cannot stop one that
may subscribe from asking for the rest. The only finer control is the
publisher's own track permissions (the `ErrNoTrackPermission` path of the
same file, "publisher did not grant subscriber permission"), which every
member's client would have to set, and which clients that predate guests
never would. A guest in the voice channel's room could receive everyone.

## Decision

### A room of its own

- A **watch link** gets its own LiveKit room, the **watch room**,
  `<fingerprint>-watch-<link id>`. The sharer's client publishes the share a
  second time there, with its sound and the sharer's microphone; guests only
  subscribe. Guests never join a voice room, and nothing else is published
  in the watch room, so subscribing to everything there is subscribing to
  the share.
- Watch rooms are apart from voice rooms by name, and no rule of voice
  applies to them: no voice state, no "one channel at a time", no share cap.
  Voice rooms keep every rule: a participant there that is not a member with
  the key tag of an enrolled key is removed, and a guest's identity
  (`guest-` and 130 random bits) never parses as a member id.
- The cost, accepted by the owner: the sharer's computer encodes and uploads
  the share twice. The client keeps the second publication modest by default
  (720p at 30 frames a second, with an option for more), and the share-health
  notes count it. The host's LiveKit forwards one more copy per guest.

### Who may do what

- **Creating a link:** a signed-in member whose role may share a screen, who
  shows a screen share in a voice channel now, for their own share only.
  New members cannot (ADR 0024). A member has one live link; a new one ends
  the old. The host turns the feature on (`[media] watch_links`, needing
  `screen_share`), because guests use the host's bandwidth; it is off by
  default.
- **The code** is 130 random bits in unpadded lowercase base32. The server
  keeps only its SHA-256 hash, returns it once, and looks it up by the hash.
  It travels in the link's fragment, which browsers do not send, so it
  reaches no access or proxy log; the page sends it only in a request body.
  It never appears in a log, an audit entry, an error or debug output.
- **The member's watch token** publishes only into their own link's room,
  only `screen_share`, `screen_share_audio` and `microphone` (those their
  role allows), subscribes to nothing and sends no data. It carries the key
  tag of the device's key, as voice tokens do.
- **A guest** gets, from an unauthenticated `POST /api/v1/watch-tokens` with
  the code alone, a token for that room alone that subscribes, is hidden, has
  no name and grants nothing else: `hidden: true`, `canPublish: false`, no
  sources, `canPublishData: false`, `canUpdateOwnMetadata: false`, not
  `roomAdmin`, not `roomCreate`. A guest can watch and hear the share and the
  member's microphone, and learn the member's nickname, the server's name and
  how many guests watch. A guest learns nothing of the other guests, not even
  that they are there, beyond that count; cannot publish media or data, set a
  name or any metadata, the room's included; cannot join any other room, see
  the voice channel or anything of the community, or stay past the link's
  end.
- **A link ends** when its member ends it or makes another, when nobody has
  shared into its room for a reconnect's grace of 60 seconds (also when they
  never start), after 24 hours, when the member leaves, is kicked or banned,
  loses the permission, when the key that created it is revoked, and when
  the host turns the feature off. Ending deletes the room, which disconnects
  every guest.

### What the server enforces, and what it trusts the client for

The server enforces, without trusting any client:

- the grants of both tokens, which LiveKit then enforces on every packet;
- how many participants LiveKit lets into a watch room: the member and the
  cap's guests, which LiveKit enforces as they join, before media flows;
- who is in a watch room: on every join it reports, LiveKit's webhook lets in
  only the link's member, with the tag of the link's key and a grant that
  only publishes, and guests whose grant publishes nothing and is hidden,
  while fewer than the cap are there; the reconciliation every 30 seconds removes anyone else,
  and guests over the cap, joined last first. Tokens issued are not counted;
  guests in the room are;
- every reason a link ends, including the grace and the expiry, checked
  every second, and rooms without a live link, deleted;
- the count of viewers everyone sees: the member's `webGuests` and the room's
  metadata, both from the guests the server admitted, written by the server
  alone;
- the rate limit per client address, the cap per link and one link per
  member.

It trusts the member's client, as it trusts it with the share itself, to
publish into the watch room only the share that it shows in voice, and only
the microphone the member has open in voice: LiveKit cannot compare two
tracks' contents. A modified client could publish other video or sound there
under the screen-share sources, to guests the member invited. It cannot reach
any other room with that token, nor make guests receive anything of the voice
channel.

### What an anonymous client can make the server and LiveKit do

- Without a code: `404` answers, 10 at once and then one every 6 seconds per
  client address (ADR 0017 for addresses behind proxies). 130 bits cannot be
  searched at that rate, or at any rate.
- With a code: tokens at that rate, each a few hundred bytes of signing.
  LiveKit lets into the room at most `watch_guests + 1` participants (the
  member and 10 guests by default, at most 50): the server creates the room
  with that `max_participants` when the link is created, and every token for
  it carries the same limit in its `roomConfig`, which LiveKit applies when a
  join creates the room, such as after LiveKit restarted (LiveKit 1.13.11,
  `pkg/service/utils.go`, `SetRoomConfiguration`; `pkg/rtc/room.go`,
  `Room.Join`, refuses with `ErrMaxParticipantsExceeded`). So while the
  member is in the room, a join beyond the cap is refused before any media
  flows. Only while the member is out of the room altogether can one guest
  beyond the cap join, and receive nothing, since nobody publishes; the
  server removes them when LiveKit reports the join.
- The limit has no slack for the member. LiveKit removes a participant that
  joins again with the same identity before counting (`RoomManager.StartSession`,
  "removing duplicate participant"), so the member reconnecting keeps their
  place. Slack would let as many guests beyond the cap receive the share as
  there is slack, for as long as the webhook and the removal take, which is
  what the limit is for. What remains: while the member is out of the room
  altogether, someone holding a code can fill the place with guests beyond
  the cap, rejoining as the server removes them, and keep the member's
  client from coming back for as long as they keep that up.
- A guest's token from the server lasts 60 seconds, long enough to connect.
  Joins to LiveKit are bounded by the room's limit and the token's life, not
  by the server's rate limit: a token can be used to join again and again
  until it expires, each join costing LiveKit a WebRTC connection, as any
  participant's. LiveKit renews the token of a connected participant itself,
  for 10 minutes at a time, so a guest who was admitted holds a token good for
  10 minutes after they leave, for their own identity alone. The member's
  token lasts 10 minutes, as voice tokens do.
- Nothing an anonymous client does reaches the database except the hash
  lookup, or reaches any other room.

### Nobody's name

The owner decided on 2026-12-07, before release, that names appear nowhere:
a count of viewers is enough, for the member sharing and for the guests.
LiveKit shows every participant of a room to the others, so with names a
guest's page, or a modified one, could read the other guests' names, and the
member saw names a stranger typed.

- A guest's token is **hidden** (`VideoGrant.hidden`). LiveKit 1.13.11 leaves
  a hidden participant out of every other participant's view: the join
  response's other participants (`pkg/rtc/room.go`, `GetOtherParticipantInfo`,
  `!op.Hidden()`), the participant updates (`Room.broadcastParticipantState`:
  "hidden participant updates are sent only to the hidden participant
  itself"), and the "subscribed" notice to the publisher
  (`pkg/rtc/subscribedtrack.go`, `OnBindAndConnected`); and LiveKit sends no
  participant an update about a hidden one other than itself
  (`pkg/rtc/participant_signal.go`, `SendParticipantUpdate`). Connection quality goes only to a
  participant and those it subscribes to, and guests publish nothing.
- What the server relies on still holds for hidden participants, read in the
  same source and proven against a real LiveKit
  (`apps/server/tests/suite/livekit_watch.rs`): a hidden guest receives the member's
  tracks (`Room.Join` and `subscribeToExistingTracks` do not look at it);
  `participant_joined` and `participant_left` webhooks are sent for it
  (`pkg/telemetry/events.go`, `ParticipantActive` and `ParticipantLeft`, which
  do not look at it); `ListParticipants` lists it (`pkg/service/roommanager.go`
  stores every participant it admits, `StoreParticipant`); and
  `max_participants` counts it (`Room.Join` counts every participant that is
  not an agent or egress). Only `Room.NumParticipants` in the room's stored
  record leaves it out, which the server does not read.
- Guests learn the count from the **room's metadata**, `{"v":1,"watching":N}`,
  which the server writes through `RoomService.UpdateRoomMetadata` at most
  once a second per room and only when it changed, on the tick that announces
  `webGuests`, so both counts agree. Setting it needs `roomAdmin`, which no
  watch token has; LiveKit refuses a guest's and the member's token.
- The count a guest sees includes themself: it is the one number the room
  holds for everyone and the member's own count, and a page that took itself
  away would show nothing, or a negative, in the second before the server
  counts it. The page shows at least one.
- LiveKit's own room record also carries a participant count
  (`Room.num_participants`, sent to every participant). It counts the member
  too and is no name; the page does not use it.

### Where a guest's token travels

The code never reaches a URL, but the LiveKit token it buys does:
`livekit-client` opens its signaling socket at `…/rtc/v1?access_token=<token>`,
through the server's own `/rtc` proxy or to the external LiveKit, as members'
voice tokens always have, and so do the tokens LiveKit renews. Anything in
front of the server or LiveKit that logs query strings records a token that
joins that watch room as that guest until it expires: 60 seconds for the
server's, 10 minutes for one LiveKit renewed. The server logs no query of any
request, at any level `RUST_LOG` selects; the hosting guide tells hosts which
setting keeps their proxy from logging the query of `/rtc`.

### The sound of "the whole computer" on Windows

What a share's "whole computer's sound" carries was checked against the client
before release (issue #85):

- **Only Windows offers it.** The main process's picker offers the computer's
  sound only where `process.platform === 'win32'`
  (`apps/desktop/src/main/capture.ts`), and one application's sound only where
  the capture helper runs, which is Windows 10 2004 and later (ADR 0027). On
  macOS and Linux a share carries no sound at all, so the question does not
  arise there.
- **It is the whole output, PartyCast's own included.** The main process
  answers the share's display-media request with `audio: 'loopback'`.
  Electron 45 documents `loopback` and `loopbackWithMute` as capturing the
  system's audio, on Windows only; the second also mutes local playback.
  Neither leaves out the app's own sound: Chromium captures the default output
  device's loopback, which holds everything rendered to it, PartyCast's voice
  playback among it. [ADR 0027](0027-one-applications-sound-from-a-capture-helper.md)
  had already seen members hear themselves through it. A member whose
  PartyCast speakers are a device other than the system's default would not
  send the call that way, but would still send every other sound; the client
  does not count on it.
- **So guests do not get it unless the member says so.** The invitation shows
  the switch "Guests hear your computer's sound", off, with what it carries
  beside it: "everything your computer plays, the voice call included: guests
  would hear the other members of this voice channel, and any notification or
  other sound". It is off again for every new link. One application's sound,
  which carries that application alone, is on by default, with a switch to
  turn it off. A share whose sound is neither is not heard.

This was established by reading the capture code and Electron's own
documentation, not by listening on Windows, which the development host cannot
run. The release checklist of the client's pull request says what a person
with Windows checks: that guests hear nothing of the computer with the switch
off, and hear the call through it with the switch on.

## Consequences

- Guests never join a voice room, so no client of before 0.5.0 sees them, and
  nothing about voice changes for members who never use watch links. Clients
  of before 0.5.0 ignore `watchLinks` in discovery and `webGuests` in voice
  state, as they ignore every unknown value.
- `webGuests` in `VoiceState` shows the channel how many guests watch, at
  most once a second per member, so a flood of guests joining and leaving
  cannot flood the channel's realtime streams.
- The member's computer pays for a second encode and upload; the host pays
  bandwidth per guest, which the hosting guide quantifies.
- Nobody sees who watches, only how many: guests are hidden in LiveKit from
  each other and from the member, and the server tells both the count.
- The server makes one more kind of call to LiveKit, at most once a second
  for each watch room, and only while its count changes.
- The watch page and the member's client are separate work items (issue
  #85); the protocol in [`spec/voice.md`](../spec/voice.md) §8 is what they
  are built against.
