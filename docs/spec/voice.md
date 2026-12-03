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
sections 4 and 5 bind servers. The key words MUST, MUST NOT, SHOULD and MAY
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

- **Chat only by default.** A server needs LiveKit only for media, so a
  fresh server, and the container image as built, serve chat with no
  LiveKit. With every switch off the server reads nothing of its `[livekit]`
  configuration.
- **Cameras and screens need voice.** They are published in voice channels,
  and voice state, the caps of §5 and joining all belong to them, so turning
  `camera` or `screen_share` on with `voice` off is a configuration error,
  not a silent no-op. A server that streams without voice would be a new
  kind of channel, added within v1 when it exists.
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
  its connection to LiveKit starts over; it counts as watching it those whose
  latest `watch-state` lists it, and forgets a participant who leaves.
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
