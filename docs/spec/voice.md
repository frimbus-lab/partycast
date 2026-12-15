# Voice Channels

**Status:** Draft, frozen with protocol v1.
**Types:** [`crates/protocol/src/voice.rs`](../../crates/protocol/src/voice.rs)
and [`realtime.rs`](../../crates/protocol/src/realtime.rs), generated into
[`packages/protocol`](../../packages/protocol).
**Endpoints:** [`openapi.json`](openapi.json), generated from the server.

Members talk, share screens and turn on cameras in voice channels. Media
flows through a [LiveKit](https://livekit.io) server (ADR 0006); the
PartyCast server decides who may join, issues the access tokens, and tells
every member who is in which channel. Sections 1 to 3 are for clients;
sections 4 and 5 bind servers. Section 8, watch links, binds both. The key words MUST, MUST NOT, SHOULD and MAY
are used as in RFC 2119.

A host chooses which media features the server offers (§6), and the
discovery document lists them in `media.features`
([`discovery.md`](discovery.md)). A server that offers none is chat only:
it has no `media`, needs no LiveKit, proxies no signaling, sends no voice
events and has no `ready.voice`.

## 1. Channels

A channel of kind `voice` ([`chat.md`](chat.md)) is one LiveKit room. It is
created, renamed, moved and deleted like a text channel, but only a server
offering `voice` creates one: elsewhere, creating one is
`403 feature_disabled`. It holds no
messages: sending one to it is `400 bad_request`, its history is empty, and
typing in it is not relayed. Deleting a voice channel disconnects everyone
in it. Clients that do not know the kind hide the channel.

## 2. Joining

`POST /api/v1/channels/{id}/voice-token` returns a `VoiceToken`:

| Field       | Meaning                                                                                               |
| ----------- | ----------------------------------------------------------------------------------------------------- |
| `token`     | A LiveKit access token for the channel's room. Opaque to clients.                                     |
| `expiresAt` | Unix seconds, 10 minutes after issue. Connect before then.                                            |
| `identity`  | The member's participant identity in LiveKit: their id, in decimal.                                   |
| `sources`   | What the member may publish: `microphone`, `camera`, `screenShare`, `screenShareAudio`. An open enum. |

The client connects to `media.livekitUrl`, or to the server's own origin
when it is absent (the server proxies LiveKit signaling under `/rtc`), with
`token`. It requests a new token for every join. LiveKit renews the token
of a connected participant itself, so a session outlasts `expiresAt`.

Errors: `400 bad_request` when the channel is not a voice channel,
`403 feature_disabled` when the server does not offer `voice`,
`404 not_found` when the channel does not exist or the member does not see
it, as a new member sees no voice channel (ADR 0024), and `429 rate_limited`
(the same allowance as other changes). LiveKit reporting a member in a room
they may not join, such as one made a new member since their token, removes
them.

**Devices.** A token belongs to the key whose session asked for it (chat.md
§11). The participant identity is the member, shared by all their devices,
so revoking any of a member's devices removes their participant; a device
that still holds a session asks for a new token and joins again. A token
issued to a key that has since been revoked joins nobody: LiveKit reporting
its participant joining removes it
([ADR 0031](../adr/0031-the-device-list-and-revocation.md)).

**Sources.** A member may publish a source when the server offers its
feature (§6) and their role has its permission; in v1 every role but
`newMember`, which has none, has every permission. `sources` lists exactly those, so a host's switch, a later role
or a moderation timeout narrows it without a client change.

| Source                            | Feature       | Permission   | Lowest role |
| --------------------------------- | ------------- | ------------ | ----------- |
| `microphone`                      | `voice`       | Speak        | member      |
| `camera`                          | `camera`      | Video        | member      |
| `screenShare`, `screenShareAudio` | `screenShare` | Share screen | member      |

`screenShareAudio` is the sound of a member's screen share, whatever it carries:
the computer's whole sound, or one application's alone (ADR 0027). Clients treat
both alike; a share has at most one.

**One channel at a time.** A member is in at most one voice channel. When
they join another one, from any device, the server disconnects their
earlier session. Joining the same channel from a second device replaces the
first connection (LiveKit refuses two participants with one identity).

**The token** is an HS256 JWT signed with the server's LiveKit API key, as
LiveKit specifies. Clients MUST NOT depend on its contents. Servers issue
one with:

- `iss`: the server's API key; `sub`: the identity; `name`: the nickname;
  `exp`: `expiresAt`.
- `video`: `room` (the room of §4), `roomJoin: true`,
  `canSubscribe: true`, `canPublish` (whether `sources` is non-empty),
  `canPublishSources` (LiveKit's names for `sources`: `microphone`,
  `camera`, `screen_share`, `screen_share_audio`), `canPublishData` (whether
  the role may watch, which every role may: for the audience messages of §7)
  and `canUpdateOwnMetadata: false`.
- `metadata`: the **key tag** of the key the token was issued to, which the
  participant cannot change and LiveKit keeps when it renews the token:
  `k1.` + `b64u(nonce)` + `.` + `b64u(mac)`, where `nonce` is 16 fresh random
  bytes and `mac` the first 16 bytes of HMAC-SHA256, keyed with the server's
  LiveKit API secret, over the ASCII `partycast-voice-key-v1`, `nonce` and
  the key's id as 8 bytes, big-endian. Other participants see the metadata
  but learn nothing from it: it differs on every token and names no key
  without the secret.

## 3. Voice state

A `VoiceState` says that a member is in a voice channel:

| Field       | Source                                                       |
| ----------- | ------------------------------------------------------------ |
| `memberId`  |                                                              |
| `channelId` | LiveKit: the room the member's participant is active in      |
| `selfMute`  | The member's client: they muted their microphone             |
| `selfDeaf`  | The member's client: they hear nobody                        |
| `video`     | LiveKit: they publish a camera track                         |
| `screen`    | LiveKit: they publish a screen-share video track (within §5) |
| `webGuests` | The server, while their watch link is live (§8); else absent |

Clients map LiveKit participants to members by identity. Speaking
indicators come from LiveKit directly, not from the server.

**Realtime frames** ([`realtime.md`](realtime.md)):

| Direction        | `type`         | Fields                                    |
| ---------------- | -------------- | ----------------------------------------- |
| client to server | `voice`        | `selfMute`, `selfDeaf`                    |
| server to client | `voiceJoined`  | `voiceState`: entered this channel        |
| server to client | `voiceUpdated` | `voiceState`: changed within this channel |
| server to client | `voiceLeft`    | `memberId`, `channelId`                   |

`ready.voice` lists every voice state when the connection opens. A
`voiceJoined` for a member already in another channel means they moved.

- A member enters voice when LiveKit reports their participant active, not
  when they request a token.
- A client sends `voice` when it joins a voice channel, whenever a switch
  changes, and after every `ready` whose `resumed` is false. The server keeps
  the latest switches of each member while it runs, so a `voice` frame sent
  before LiveKit reports the join still applies. Like `status`, changes
  apply at most once a second; a frame that comes sooner waits for the rest
  of the second and replaces any frame already waiting.
- Clients SHOULD mute the microphone while deafened and report both.

**Reconnects.** Voice state belongs to LiveKit sessions, not to realtime
connections: closing the realtime WebSocket does not leave voice.

- A client that resumes receives the voice events it missed; otherwise it
  reads `ready.voice`.
- When LiveKit resumes a participant's connection after a network change,
  nothing changes. When the client reconnects as a new participant, members
  may see it leave and enter again.
- When the server restarts, media keeps flowing: within seconds of starting
  it rebuilds who is in voice from LiveKit (§4). Switches are restored as
  clients send `voice` after their non-resumed `ready`.

## 4. LiveKit integration

This section binds servers. Clients never see it.

**Rooms** are named `<fingerprint>-voice-<channel id>`, with the server's
fingerprint ([`identity.md`](identity.md)) and the channel id in decimal.
LiveKit does not separate rooms by API key: any key of a LiveKit server can
join and administer any room on it. The fingerprint keeps the rooms of
servers sharing one LiveKit apart, and each server acts only on its own
rooms.

**Webhooks.** LiveKit posts events to `POST /livekit/webhook` on the
server, outside `/api/v1` and the OpenAPI document. The server:

1. Verifies the `Authorization` header (optionally prefixed `Bearer `): an
   HS256 JWT signed with the webhook key, whose `iss` is that key, whose
   `nbf` and `exp` include the present (with 60 seconds of tolerance), and
   whose `sha256` claim is the standard base64 SHA-256 of the body.
   Otherwise it answers `401`.
2. Ignores, with `200`, an event whose `id` it has already applied, and
   events about rooms that are not its own.
3. Applies `participant_joined` (enter, if the identity is a member who
   may join the room's channel, a voice channel, and the participant's
   metadata is the key tag of one of that member's keys (§2); any other
   participant is removed, so are tokens issued before key tags were),
   `participant_left` and `participant_connection_aborted` (leave),
   `track_published` and `track_unpublished` with source `CAMERA` or
   `SCREEN_SHARE` (the `video` and `screen` flags) and `room_finished`
   (everyone leaves). Events about a participant other than the member's
   current one change nothing; of two sessions, the one that joined last
   wins.

The webhook key is the server's own API key unless the host configures
another. Every API secret and webhook secret is at least 32 bytes, and a
server refuses to start with a shorter or empty one: anyone holding the
webhook secret can post to `/livekit/webhook`. LiveKit signs every webhook with one key and sends every event to
every configured URL, so servers that share a LiveKit share its webhook key
and receive each other's events, which rule 2 discards.

**Reconciliation.** When it starts and every 30 seconds, the server lists
its rooms and their participants through LiveKit's `RoomService`, signed
with its own key, and corrects voice state to match, announcing each
change. A change a webhook made after the listing began is kept. It removes
participants who are not members, and sends again every grant that differs
from the one it wants for that member now: the member's sources (§2),
without screen sharing while over the cap (§5).

**Calls to LiveKit** are made one at a time, in the order the changes
behind them happened. A grant is sent as wanted when the call is made, not
when it was asked for. A call that fails is not repeated as such; the next
reconciliation finds what still differs and corrects it.

**Servers sharing a LiveKit** each have their own API key, and so their own
tokens and API calls, but no isolation from each other: each key can reach
every room. Only servers whose hosts trust each other should share one.

## 5. Limits

- **Screen shares:** at most four members of a room show a screen share at
  once. Clients SHOULD not offer sharing while four voice states of the
  channel have `screen`. When a fifth member publishes a share anyway, the
  server revokes their `screenShare` and `screenShareAudio` sources in
  LiveKit, which ends the share, and grants them again once that
  participant's screen tracks are gone. The share never shows in `screen`.
- **Channels:** a member is in one voice channel at a time (§2).
- **Tokens:** requests share the rate limit of other changes.

## 6. Media features

A host turns media features on in the server's configuration, under
`[media]` or with `PARTYCAST_MEDIA__*` variables:

| Switch         | Feature       | Default       | Offers                              |
| -------------- | ------------- | ------------- | ----------------------------------- |
| `voice`        | `voice`       | off           | Voice channels and microphones      |
| `camera`       | `camera`      | same as voice | Cameras in voice channels           |
| `screen_share` | `screenShare` | same as voice | Screen shares, with audio, in voice |
| `watch_links`  | `watchLinks`  | off           | Watch links for browser guests (§8) |

`watch_guests`, 1 to 50 and 10 when absent, is how many guests may watch one
watch link at once. Every guest is one more copy of the stream that the
host's LiveKit sends.

- **Chat only by default.** A server needs LiveKit only for media, so a
  fresh server, and the container image as built, serve chat with no
  LiveKit. With every switch off the server reads nothing of its `[livekit]`
  configuration.
- **Cameras and screens need voice.** They are published in voice channels,
  and voice state, the caps of §5 and joining all belong to them, so turning
  `camera` or `screen_share` on with `voice` off is a configuration error,
  not a silent no-op. A server that streams without voice would be a new
  kind of channel, added within v1 when it exists.
- **Watch links need screen sharing.** Guests watch a member's screen share,
  so turning `watch_links` on with `screen_share` off is a configuration
  error, as is a `watch_guests` outside 1 to 50. Watch links stay off unless
  the host turns them on, because guests use the host's bandwidth.
- **Voice on needs LiveKit.** With `voice` on, the server refuses to start
  without a valid `[livekit]` section.
- **Turning voice off keeps voice channels.** They stay listed, and can be
  renamed, moved and deleted, so turning voice on again restores them
  unchanged. Joining them is `403 feature_disabled`, and clients hide them
  while `media.features` lacks `voice`. Nothing is deleted.
- **Turning a feature off** narrows the sources of new tokens, and the
  first reconciliation after the restart narrows the grants of members
  already connected, ending their tracks of that source.

`media.features` is new within v1. Clients treat a missing `media`, or a
`media` without `features`, as chat only: servers that predate it offer no
voice.

## 7. Audience

A member sharing a screen sees who watches it. Viewers say what they watch
with LiveKit data messages, sent reliably, on the topic
`partycast.audience.v1`, and only to the participants concerned
(`destinationIdentities`). Each is UTF-8 JSON:

| Message                                            | Meaning                                                                                 |
| -------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `{"v": 1, "type": "watch-state", "watching": […]}` | The receiver's identity if the sender watches its screen share now; else an empty list. |
| `{"v": 1, "type": "sync-request"}`                 | Send me your `watch-state`.                                                             |

- A viewer tells a sharer whenever the answer for that sharer changes, and
  each message is the whole answer, so a lost or late message is repaired by
  the next. It names no other sharer: a viewer only ever tells a sharer about
  that sharer's own share.
- A viewer answers a `sync-request` with its `watch-state`, to the sender
  alone, only if the sender publishes a screen share it can see, and at most
  once a second for each sender.
- A sharer sends a `sync-request` to everyone when its share starts and after
  its connection to LiveKit starts over, and to each participant who joins
  while it shares: LiveKit can deliver a newcomer's `watch-state` before it
  tells the sharer who joined, and a message whose sender the sharer does not
  know yet is lost. It counts as watching it those whose latest `watch-state`
  lists it, and forgets a participant who leaves.
- A screen share that is not published is not watched. A viewer still
  waiting for a sharer who left (ADR 0018) tells them it watches again as
  soon as it sees the share published again, so the sharer's count is
  repaired after its reconnect whichever of the publication and the
  `sync-request` the viewer sees first.
- Clients never relay another's state, and read no payload over 1 KiB.
  Messages with another topic, version or shape are ignored. Receivers accept
  up to four identities in `watching`, and look only for their own.

It is advisory: a modified client can say what it likes about itself. Servers
take no part; they only grant data publishing in tokens (§2).

## 8. Watch links

A member sharing a screen in a voice channel may invite people to watch it in
a browser, with no account and no client: **guests**. The invitation is a
**watch link**, `<origin>/watch#<code>`. Guests never join the voice
channel's room. The member's client publishes the share a second time into a
room that exists only for the link, the **watch room**, and guests only
subscribe there ([ADR 0038](../adr/0038-watching-a-screen-share-in-a-browser.md)).
A server offers watch links only when `media.features` lists `watchLinks`
(§6). This section binds clients and servers.

### Creating and ending a link

`POST /api/v1/watch-links`, with no body, creates the member's watch link and
returns a `WatchLink`:

| Field       | Meaning                                                                                      |
| ----------- | -------------------------------------------------------------------------------------------- |
| `id`        | The link's id. Ids are never reused.                                                         |
| `code`      | The link's secret: 26 characters of unpadded lowercase base32 (RFC 4648), 130 random bits.   |
| `endsAt`    | Unix seconds, 24 hours after creation: the link ends then at the latest.                     |
| `maxGuests` | How many guests may watch at once, as the host set it (`watch_guests`).                      |
| `publish`   | A `VoiceToken` (§2) for the watch room, whose `sources` say what the member publishes there. |

- A member has at most one live link. Creating one ends their earlier link.
- The server returns the code only here and stores only its SHA-256 hash.
  Clients put the code in the link's fragment, which browsers do not send,
  so it reaches no access log; a guest's client sends it only in the body of
  `POST /api/v1/watch-tokens`. Servers never write a code to a log, an audit
  entry, an error or debug output.
- The member must be allowed to share a screen and must show a screen share
  in a voice channel now: their voice state has `screen` (§3).

Errors: `403 feature_disabled` when the server does not offer `watchLinks`,
`403 forbidden` when the member's role may not share a screen (a new member,
ADR 0024), `409 not_sharing` when they show no screen share in voice, and
`429 rate_limited` (the allowance of other changes).

`DELETE /api/v1/watch-links/{id}` ends the member's own link: `204`. Another
member's link, or one that has ended, is `404 not_found`.

**The member's token** is a voice token (§2) except that `video.room` is the
watch room, `canSubscribe` and `canPublishData` are `false`, and
`canPublishSources` holds, of `screen_share`, `screen_share_audio` and
`microphone`, those the member's role may publish (§2). Its metadata is the
key tag (§2) of the key whose session created the link. The member's identity
in the watch room is their id, as in voice.

The member's client publishes into the watch room the share's video, its
sound if the share has any, and the member's microphone. It SHOULD keep that
second publication modest (720p at 30 frames a second), since the member's
computer encodes and uploads the share twice. The microphone the guests hear
SHOULD follow the member's mute and push-to-talk in voice, and MUST NOT be
open while it is closed in voice.

### Guests

`POST /api/v1/watch-tokens` takes no session. Its body is a
`CreateWatchToken`, `{ "code": … }`, and it returns a `WatchToken`. A guest
gives no name, and none is asked for, sent or kept: guests are anonymous to
everyone, the member included.

| Field        | Meaning                                                                                        |
| ------------ | ---------------------------------------------------------------------------------------------- |
| `token`      | A LiveKit access token for the watch room. Opaque to clients.                                  |
| `expiresAt`  | Unix seconds, 60 seconds after issue. Connect before then.                                     |
| `identity`   | The guest's participant identity: `guest-` and 26 characters of base32, new for every token.   |
| `livekitUrl` | As `media.livekitUrl` in discovery. Absent: the server's own origin, with signaling at `/rtc`. |
| `nickname`   | The sharing member's nickname on this server.                                                  |
| `serverName` | The server's name, as discovery gives it.                                                      |

The server checks, in this order, and answers the first that fails:

1. `429 rate_limited`: requests per client address (ADR 0017) are limited to
   10 at once, and one more every 6 seconds.
2. `403 feature_disabled`: the server does not offer `watchLinks`.
3. `404 not_found`: the code is malformed, unknown, or its link has ended.
   The response is the same in each case. A well-formed code is looked up by
   its hash, so no comparison depends on a link's secret.
4. `409 watch_full`: the link is live but as many guests are in its room as
   `maxGuests`. Tokens issued do not count; guests admitted to the room do.

**A guest's token** is an HS256 JWT signed like a voice token (§2), with `sub`
the guest's identity, no `name`, no metadata, and `video` granting only
`room` (the watch room), `roomJoin: true`, `canSubscribe: true`,
`hidden: true`, `canPublish: false`, `canPublishData: false` and
`canUpdateOwnMetadata: false`: no sources, no `roomAdmin`, no `roomCreate`.
A guest therefore publishes no media and no data, cannot set a name,
metadata or the room's metadata, and its token joins no other room. Being
hidden, LiveKit tells no other participant of the room about it: not that it
joined or left, nor its identity.

A guest's token lives only until the page connects with it. LiveKit renews the
token of a connected participant itself, so a guest who stays connected keeps
watching; a client that has to connect again from the start asks for a new
token, and never reuses one. The member's token lives 10 minutes, as voice
tokens do.

Both tokens also carry `roomConfig` with `maxParticipants` (below), which
LiveKit applies to the room when a join with the token creates it.

`livekit-client` sends the token it connects with, and those LiveKit renews,
in the query of its signaling request (`/rtc/v1?access_token=…`), as it does
members' voice tokens. Servers never log the query of a request, and hosts
should not log the query of `/rtc` requests either.

### Who sees what

- **A guest** learns the member's nickname and the server's name (from the
  `WatchToken`), receives the member's tracks, and learns how many guests
  watch (the room's metadata, below). It learns nothing else of other guests:
  LiveKit hides them.
- **The member** learns how many guests watch (`webGuests`, below), and
  nothing else of them: LiveKit hides guests from the member's participant
  too.
- Both counts are the same number, the guests in the room, taken from the
  server's roster at the same tick of at most once a second; a guest's own
  count includes themself. A guest's client SHOULD show at least one, since
  its guest watches even before the server has counted them.

### The room's metadata

The server alone sets the watch room's metadata (LiveKit's
`RoomService.UpdateRoomMetadata`, which needs `roomAdmin`, which no watch
token grants), to a `WatchRoomMetadata`, `{"v":1,"watching":N}`: `v` is the
version of this shape, and `watching` how many guests are in the room. Every
participant receives it when it joins and whenever it changes.

- The server writes it when the count differs from what the room holds, at
  most once a second for each room, the latest count, and never when it did
  not change. It writes it into a room it creates, and again into one the
  reconciliation creates anew, or that LiveKit lists without it.
- A room a join creates, after LiveKit lost it, has no metadata until the
  count next changes or the reconciliation sees it.
- Clients MUST ignore metadata that is not this shape, of another version, or
  not a whole number, and show no count rather than a wrong one.

### The watch room

Watch rooms are named `<fingerprint>-watch-<link id>`, the link id in
decimal. No rule of voice applies to them: a participant there has no voice
state, a member is in a voice channel and in their watch room at once, and
the caps of §5 ignore it. Conversely a `guest-` identity never names a member:
LiveKit reporting one in a voice room removes it, as any participant that is
not a member (§4).

Only these may be in the watch room of a live link:

- **The link's member**, with the identity of their id, whose metadata is the
  key tag of the link's key, and whose permission, as LiveKit reports it,
  neither subscribes nor publishes data. They must still be allowed to share
  a screen.
- **Guests**: a `guest-` identity whose permission publishes nothing and is
  hidden, when LiveKit reports it, while fewer guests than the cap are in the
  room.

Anyone else is removed when LiveKit reports them joining, and by the
reconciliation, which also removes the guests who joined last while more than
the cap are there.

LiveKit itself refuses a join beyond `maxGuests + 1` participants, the member
and the cap's guests, hidden ones counted, before any media flows: the server creates the room
with that `max_participants` when the link is created, and its tokens carry it
for a room a join creates, such as after LiveKit restarted. LiveKit replaces a
participant that joins again with the same identity before it counts, so the
member reconnecting keeps their place while the guests fill the rest. A room
that already runs keeps the limit it was created with, so a cap the host
changes applies to rooms created afterwards; the webhook and the
reconciliation enforce the current cap on guests either way.

### A link ends

A link ends, and its room is deleted, which disconnects every guest, when:

- its member ends it, or creates another;
- nobody has fed it for 60 seconds. A link is fed while its member's
  participant in the watch room publishes a screen-share track and their
  voice state shows a screen share. The 60 seconds, a reconnect's grace,
  start when the link is created, when a server starts with it, and whenever
  it stops being fed;
- 24 hours after it was created;
- its member leaves the server, is kicked or banned;
- the key whose session created it is revoked. Revoking another of the
  member's devices leaves the link, whose participant carries the tag of a
  key still enrolled;
- its member's role no longer allows sharing a screen;
- the host turns `watch_links` off: when the server starts without them,
  every link ends, so none comes back when they are turned on again.

A link that ended answers `404` at once, even before its room is gone.
Servers check the grace and the expiry at least once a second.

The audit log records `watchLinkCreated` and `watchLinkEnded`, with the link
as `targetId` and, for an end, why as `detail`: `ended` and `replaced` with
the member as actor, `expired`, `notSharing`, `permission` and `featureOff`
with none. A link that ends because its member was removed or its key revoked
has no entry of its own: the removal or revocation has one.

### Who watches

While a member's link is live, their `VoiceState` has `webGuests`: how many
guests are in its room, `0` when nobody watches. It changes with
`voiceUpdated`, at most once a second for each member; a change that comes
sooner waits for the rest of the second, and the latest count is the one
announced. Clients that predate it ignore it. It is the count guests read in
the room's metadata.

### LiveKit integration

This part binds servers.

- **Webhooks** about watch rooms are verified and deduplicated as in §4. A
  server applies `participant_joined` (admit or remove, as above),
  `participant_left` and `participant_connection_aborted`, `track_published`
  and `track_unpublished` with source `SCREEN_SHARE` from the member's
  participant (whether the link is fed), and `room_finished` (nobody is in
  the room; the link stays). Rooms of other servers are ignored.
- **Reconciliation**, at start-up and every 30 seconds with that of voice,
  ends links past their expiry or whose member may no longer share a screen,
  deletes every one of the server's watch rooms without a live link, removes
  who may not be in the others, and takes their participants as the count.
  It creates again, with its limit, the room of a live link that LiveKit no
  longer holds, and writes the count into its metadata again.
- **Hidden participants.** LiveKit 1.13.11 sends `participant_joined` and
  `participant_left` for hidden participants, lists them in
  `ListParticipants` with `permission.hidden`, and counts them toward
  `max_participants`; the server relies on all three.
- **Restarts.** Links are stored, and media flows through LiveKit, so guests
  keep watching while the server restarts; within seconds of starting, it
  follows its live links again, each with a fresh grace.
- **Calls to LiveKit** are made one at a time with those of voice (§4).
  Unlike voice's, a watch room's deletion that LiveKit refuses, or that finds
  the queue of calls full, is asked again 1, 2, 4 and 8 seconds after the
  attempt before, without holding up other calls, because guests keep
  watching until the room is gone. If all five attempts fail, the
  reconciliation deletes the room once LiveKit answers: while LiveKit
  answers, a room outlives its link by at most about 15 seconds.

### Limits

- One live link per member, and `watch_guests` guests per link.
- `POST /api/v1/watch-tokens`: 10 requests at once per client address, then
  one every 6 seconds.
- An anonymous client without a code gets only `404` answers, at that rate.
  With a code it gets tokens that let at most `watch_guests` participants
  receive one member's share, until the link ends. Joins to LiveKit are
  bounded by the room's limit and the token's life, not by this rate limit:
  a token can be used to join again until it expires.
