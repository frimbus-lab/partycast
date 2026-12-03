# Joining and Sign-in

**Status:** Draft, frozen with protocol v1.
**Types:** [`crates/protocol/src/auth.rs`](../../crates/protocol/src/auth.rs),
generated into [`packages/protocol`](../../packages/protocol).
**Endpoints:** [`openapi.json`](openapi.json), generated from the server.

This document specifies invitation links and the HTTP endpoints that carry
the handshake of the [identity specification](identity.md) §7. Paths are
relative to the server origin. Bodies are JSON with camelCase names.

The key words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119.

## 1. Invitation links

```text
<origin>/i/<code>#<fingerprint>
https://amigos.example.com/i/mfrggzdfmztwq2lk#pc1-kzdvvj2umnduyauf35o36k6kw462mujv
```

| Part          | Meaning                                                                                |
| ------------- | -------------------------------------------------------------------------------------- |
| `origin`      | The server origin as defined in identity §2. The client sends every request to it.     |
| `code`        | The invitation code: opaque and case-insensitive, at most 64 ASCII letters and digits. |
| `fingerprint` | The server fingerprint the client pins before signing in (identity §3).                |

- The fingerprint is in the fragment, so browsers never send it to the
  server and a server cannot alter it in transit.
- Servers SHOULD generate codes with at least 80 bits of randomness and store
  only their hashes.
- A client given a link MUST reject it if the origin or fingerprint is
  malformed, and MUST NOT sign in if the discovery document's fingerprint
  differs from the link's.

### App links

A server MAY also offer the same invitation as an app link, which opens the
installed app directly:

```text
partycast://<host>[:<port>]/i/<code>#<fingerprint>
partycast://amigos.example.com/i/mfrggzdfmztwq2lk#pc1-kzdvvj2umnduyauf35o36k6kw462mujv
```

- The origin is that of the URL `https://<host>[:<port>]`, or
  `http://<host>[:<port>]` when the host is a loopback host (identity §2), as
  a WHATWG URL parser computes it. The client MUST reject the link unless
  that origin is valid under identity §2.
- The code and fingerprint are those of the web link, under the same rules.
- A client MUST reject a link of either form with user information, a query,
  or any path other than `/i/<code>`.

### Landing page

A web link opened in a browser reaches the server as `GET /i/<code>`. The
server answers with an HTML page that names the community, offers to open the
invitation in the app, and links to the app's downloads.

- The server MUST serve the same page for every code of the form in the table
  above, whether the code is valid, unknown, expired, revoked or used up. The
  page MUST NOT reveal whether a code is usable: only redeeming it (§2) does,
  so an unauthenticated visitor cannot use the page to test codes.
- Any other path under `/i/` gets a `404` page. The code is checked as
  written, before percent-decoding, so `/i/abc%41` is not found.
- The fingerprint never reaches the server. The page's script reads the
  fragment in the browser and builds the app link from the page's host, path
  and fragment. If the fragment is not a well-formed fingerprint, the page
  offers no app link and says the link is incomplete.
- The page loads nothing from other origins, and is served with
  `Referrer-Policy: no-referrer`, so following a download link does not send
  the code to the download site, and with `Cache-Control: no-store`.
- The page is in English or Brazilian Portuguese, chosen by
  `Accept-Language`, with `Vary: Accept-Language`.

A recovery link (§5) reaches the server as `GET /r/<code>` and gets a page
built the same way, under the same rules, whose texts say that it recovers a
membership. A code there is well-formed when it is a code of identity §13
(26 base32 characters, in any letter case); any other path under `/r/` gets
the `404` page.

## 2. Sign-in

### `POST /api/v1/auth/challenge`

Request: `{ "clientNonce" }`, a fresh `b64u` of 32 random bytes.

Response: `{ "serverNonce", "issuedAt", "proof" }`, where `proof` is the
server's signature over the server message (identity §6). The client MUST
verify `proof` with the pinned key before sending anything else.

### `POST /api/v1/auth/session`

Request:

```json
{
  "key": "ed25519:…",
  "serverNonce": "…",
  "signature": "…",
  "join": { "invitation": "mfrggzdfmztwq2lk", "nickname": "Ana" },
  "label": "Laptop"
}
```

`signature` is the member's signature over the member message. `join` is
optional: a key that already belongs to a member signs in and `join` is
ignored; any other key becomes a new member. Instead of `join`, a request
may carry `enroll: { "code" }` to add the key to an existing member (§5); a
request with both is `400 bad_request`, before the challenge is looked up.
`join` takes one of three forms (§4):

| Form                           | Accepted when                        | Role                                       |
| ------------------------------ | ------------------------------------ | ------------------------------------------ |
| `{ "invitation", "nickname" }` | Always                               | The one the invitation grants              |
| `{ "password", "nickname" }`   | A server password is set             | The password role: `newMember` or `member` |
| `{ "nickname" }`               | Discovery's `access` lists `request` | `newMember`                                |

With `invitation`, any `password` is ignored: an invitation never needs the
password. Nicknames are trimmed and MUST be 1 to 32 characters, at least one
of them visible, with no control, format or other invisible characters
(zero-width joiners and variation selectors inside emoji are allowed), nor
the Braille pattern blank U+2800, which renders as nothing.
[`test-vectors/names-v1.json`](test-vectors/names-v1.json) lists the exact
white space, invisible and joiner characters, with example names; the server
and the desktop client test against it.

A body that is not valid JSON of this shape is rejected with `bad_request`
before the challenge is looked up, so it does not use the challenge.

The server checks a join in this order, and answers with the first check
that fails:

1. the challenge and signature (`authentication_failed`);
2. bans: a banned key is refused with `banned`, with or without `join`;
3. the invitation (`invitation_invalid`) or the password
   (`password_incorrect`, §4); a join with neither an invitation nor a
   correct password, on a server whose `access` does not list `request`, is
   `invitation_invalid`;
4. the nickname rules (`invalid_nickname`);
5. nickname uniqueness: a nickname that matches another member's (chat.md
   §1) is refused with `nickname_taken`, and does not use the invitation;
   the client asks for another nickname.

So nobody without an invitation or the password can learn which nicknames
are taken.

`label` is optional and names the device whose key joins or enrolls
(chat.md §11). It
follows the nickname rules and is trimmed the same way; a label that breaks
them is refused with `bad_request` before anything else is done with the
join. It is ignored for a key that already belongs to a member.

A key that was revoked from its member (chat.md §11) and signs in without
`join` is refused with `device_revoked`, after the ban check: the client says
that this device was signed out, and offers to link it again. With `join`,
such a key becomes a new member like any other key; a banned one is still
refused with `banned`. Every successful sign-in records the day its key was
last used (`Device.lastSeenAt`).

Response: `{ "token", "expiresAt", "member" }`. The token is opaque and lasts
24 hours; clients sign in again to get a new one. Joining and the first
session happen atomically: a failed join does not use the invitation.

### Sessions

Authenticated requests send `Authorization: Bearer <token>`; the scheme name
is case-insensitive.

| Endpoint                      | Result                             |
| ----------------------------- | ---------------------------------- |
| `GET /api/v1/me`              | The signed-in `member`             |
| `DELETE /api/v1/auth/session` | Ends the session; `204 No Content` |

Servers allow cross-origin requests (CORS) from any origin, with the
`Authorization` and `Content-Type` request headers and `Retry-After` exposed.
Clients such as the desktop app call the API from their own origin; because
sessions are bearer tokens and never cookies, a page on another origin gains
nothing without a token.

## 3. Errors

Every error response has the body `{ "error", "message" }`. Clients act on
`error` and MUST treat unknown codes like `internal`; `message` is English
text for developers.

| Status | `error`                 | Meaning                                                                  |
| ------ | ----------------------- | ------------------------------------------------------------------------ |
| 400    | `bad_request`           | The body is malformed; `message` says how                                |
| 400    | `invalid_nickname`      | The nickname breaks the rules above                                      |
| 401    | `authentication_failed` | The challenge or signature was rejected; request a new challenge         |
| 401    | `unauthorized`          | The session token is missing, unknown or expired                         |
| 403    | `not_a_member`          | The key is valid but not a member; join first                            |
| 403    | `invitation_invalid`    | The invitation or code is unusable, or a join has no way in (§2, §4, §5) |
| 403    | `password_incorrect`    | The server password is wrong (§4)                                        |
| 403    | `banned`                | The key is banned from this server (chat.md §9)                          |
| 403    | `device_revoked`        | The key was revoked from its member; link the device again               |
| 403    | `feature_disabled`      | The host turned off the media feature this needs (voice §6)              |
| 404    | `not_found`             | No such endpoint                                                         |
| 409    | `nickname_taken`        | Another member's nickname matches this one (chat.md §1)                  |
| 409    | `key_in_use`            | The key to enroll is, or was, another member's (§5, §7)                  |
| 409    | `last_device`           | The member's only key cannot be revoked; leave instead (chat §11)        |
| 405    | `bad_request`           | The endpoint does not support the method                                 |
| 429    | `rate_limited`          | Too many requests; retry after the `Retry-After` header's seconds        |
| 500    | `internal`              | An unexpected server error; details are in the server log                |
| 503    | `busy`                  | Too many sign-ins or password checks in progress; retry later            |

`authentication_failed` covers every verification failure, as identity §7
requires, and every failure of a step-up proof (identity §12).

Servers rate-limit sign-in and landing pages per client address, and changes
per member. Joins without an invitation have their own limits (§4). A
`429` response carries `Retry-After` in seconds; clients wait at least that
long before retrying.

## 4. Server password and requests

A server may let people join without an invitation
([ADR 0035](../adr/0035-the-server-password.md)): with a password its
admins share, or, when its configuration's `access` lists `request`, with
only a nickname. Discovery's `access` lists `password` exactly when a
password is set, and `request` when the server takes requests. Both are
alternatives to an invitation, which keeps working.

### Password

```text
normalized = NFC(password)              # 8 to 128 characters after normalizing
hash       = Argon2id(password = UTF-8(normalized), salt = 16 random bytes,
                      m = 19456 KiB, t = 2, p = 1, version 0x13, length = 32)
stored     = PHC string, e.g. "$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>"
```

- A password is 8 to 128 characters (Unicode scalar values) after Unicode
  NFC normalization, and is normalized before hashing, so canonically
  equivalent passwords are the same password.
- The server stores only the PHC string (RFC 9106 Argon2id), never the
  password, and never logs it or records it in the audit log.
- The server verifies with the parameters in the stored string, and, after
  a correct password, rehashes it with its current parameters when they
  differ.
- A wrong password is `403 password_incorrect`. A password that breaks the
  length rule is wrong.
- People who join with the password get the server's password role:
  `newMember` by default, who wait in the welcome channel for approval
  (chat.md §1), or `member` if the admins chose it.
- Changing or removing the password affects nobody who already joined.

### Requests

`{ "nickname" }` alone joins as a `newMember`, who waits in the welcome
channel for approval, when `access` lists `request`. Without `request`, such
a join is `403 invitation_invalid`. A server never offers `open`, joining
as a full member without approval: one configured with it refuses to start.

### Reaching a server by its address

Joining with the password or a request, unlike an invitation, starts from no
link: the person has the server's address, and perhaps its fingerprint. A
client reaches such a server as follows; there is no link format for it.

- The address names an origin (identity §2) and nothing else: no path but
  `/`, no query, fragment or user information. A client MAY read a bare host
  or `host:port` as `https://`. Identity §2 allows `http` only on a loopback
  host, so without TLS nothing else can be reached this way.
- A fingerprint is optional. With one, the discovery document MUST present
  it, as for an invitation link (§1).
- Without one, the client fetches the discovery document and checks that its
  key matches its own fingerprint. Before it sends anything else to the
  server, the client MUST show the person the community's name, the origin
  and that fingerprint, say that it will remember this identity from now on,
  and that a fingerprint an admin gave them must be this one; it continues
  only once the person confirms. From then on the fingerprint is pinned like
  one from an invitation link.
- An origin the client has already pinned keeps its pin: a different
  fingerprint, given or presented, is a pin conflict the person resolves by
  forgetting the server, never a silent re-pin.
- The client then offers what discovery's `access` lists: the password where
  it lists `password`, a nickname alone where it lists `request`, and, where
  it lists neither, says that an invitation is needed.
- A client limits how often it fetches discovery documents for addresses it
  was given, as it does for invitation links it inspects.

### Limits

Per client address (an IPv4 address, or the /64 network of an IPv6 one,
found as [ADR 0017](../adr/0017-trusted-proxies-for-client-addresses.md)
describes), wrong passwords and attempts to join through `request`, refused
or not, count together:

- after five in 15 minutes, a join without an invitation from that address
  is `429 rate_limited`, with `Retry-After` until the oldest of the five is
  15 minutes old, even with the right password;
- twenty in 24 hours lock the address out of such joins for 24 hours.

There is no limit across addresses, which would let anyone lock everyone
out. A server computes at most two password hashes at once, outside its
database lock; beyond that, a join with a password, or setting one, is
`503 busy` with `Retry-After`. Joins with an invitation are not affected by
these limits.

### Administration

| Endpoint                         | Who   | Body → response                             |
| -------------------------------- | ----- | ------------------------------------------- |
| `GET /api/v1/server/access`      | admin | → `{ password: { set, role, changedAt? } }` |
| `PUT /api/v1/server/password`    | admin | `{ password, role? }` → `204`               |
| `DELETE /api/v1/server/password` | admin | → `204`                                     |

`role` is `newMember` or `member`; absent, it stays as it was. A password
that breaks the rules, or another role, is `400 bad_request`. Removing a
password when none is set changes nothing. The host may do the same from
the command line with `partycast-server password set [--role new-member|member]`,
which reads the password from a prompt or the first line of standard input,
never from an argument, and `partycast-server password remove`. Each change
is recorded in the audit log as `passwordSet` (with the role as `detail`) or
`passwordRemoved` (chat.md §4).

## 5. Enrolling a key for an existing member

A **device invitation** (chat.md §11) and a **recovery link** (chat.md §12)
carry a code of identity §13, bound to an existing member, used once, and
stored only as its SHA-256 hash. Redeeming either is a sign-in (§2) whose
body has `enroll` instead of `join`:

```json
{
  "key": "ed25519:…",
  "serverNonce": "…",
  "signature": "…",
  "enroll": { "code": "ucq2fi5euwtkpkfjvkv2zlnov4" },
  "label": "Laptop"
}
```

The server checks, in this order, and answers with the first check that
fails:

1. the challenge and signature (`401 authentication_failed`);
2. bans: a banned key is `403 banned`;
3. the code: an unknown, expired, used or revoked code, and a malformed one,
   are all `403 invitation_invalid`, with the same body. The lookup is one
   indexed query, so neither the response nor its timing tells these cases
   apart. A recovery link whose maker may no longer make one for its member
   (chat.md §12) is refused the same way, and stays unused;
4. the key:
   - a key of the code's member signs in as usual, and the code stays
     unused;
   - a key of another member, or a key revoked from another member who still
     is one, is `409 key_in_use`; the client offers to leave that other
     membership first ([ADR 0029](../adr/0029-linked-devices-are-separate-keys-on-each-server.md));
   - any other key, and a key revoked from the code's own member, is added
     to that member, with a new device id. A revoked key added again is no
     longer listed among the member's revoked keys.

The response is the `Session` of §2, whose `member` is the existing member:
same id, nickname, role and history. In one transaction with the session,
the server:

- records the key with `enrolledVia` `device` or `recoveryLink`, the label,
  and, for a device invitation, `addedBy`: the device id of the key that made
  it (chat.md §11);
- marks the code used by that key, so it works once;
- records `deviceAdded` in the audit log, and for a recovery link
  `memberRecovered` with the detail `link` (chat.md §4);
- for a recovery link made with `signOutDevices`, revokes every other key of
  the member, each recorded as `deviceRevoked` with the member as actor, as
  chat.md §11 describes revoking.

Then the member's connections receive `devicesUpdated` (realtime.md §1). A
recovery link that signed out the member's other keys closes all of the
member's connections with `4009` and removes the member's voice participant
(voice.md §2), as revoking does; the new key has no connection yet. A
refused enrollment changes nothing and spends no code.

Codes are case-insensitive: the server lowercases a code before hashing it.
A recovery link is shared as `<origin>/r/<code>#<fingerprint>` or
`partycast://<host>[:<port>]/r/<code>#<fingerprint>` (identity §13), and its
web form has a landing page (§1). Device invitations are never shown as
links. Discovery announces both with the identity feature `recoveryLinks`.

## 6. Pairing relay

A server that lists the identity feature `pairing` relays the linking of a
new device ([ADR 0030](../adr/0030-pairing-through-a-joined-server.md),
identity §15). The relay forwards frames between two connections and reads
none of them; it never logs what they carry.

| Endpoint                            | Who    | Result                                      |
| ----------------------------------- | ------ | ------------------------------------------- |
| `POST /api/v1/pairing`              | member | `201 { slot, expiresAt }`                   |
| `GET /api/v1/pairing/{slot}` (`ws`) | anyone | The relay's WebSocket, `wss://` for `https` |

- `POST /pairing` opens a slot for the signed-in member: `slot` is `c32` of
  5 random bytes (8 uppercase characters, identity §15.1), and `expiresAt`
  the Unix second at which it ends, 10 minutes after it opened. A member has
  one open slot: opening another ends the earlier one, whose connections
  receive `end` with `expired`. It counts against the member's limit on
  changes.
- `GET /pairing/{slot}` decodes `slot` as `c32`, so any case, `I`, `L`, `O`
  and hyphens are accepted. A slot that is unknown, ended or past its
  10 minutes is `404 not_found`, before the upgrade. Upgrades, found or not,
  are limited to 10 a minute per client address (found as
  [ADR 0017](../adr/0017-trusted-proxies-for-client-addresses.md)
  describes), beyond which they are `429 rate_limited` with `Retry-After`,
  so the 40 bits of a slot cannot be searched.
- Slots live in the server's memory: a restart ends them.

Frames are JSON text messages with a `type`:

| From  | `type`  | Fields   | Meaning                                                                |
| ----- | ------- | -------- | ---------------------------------------------------------------------- |
| host  | `host`  | `token`  | First frame: a session token of the member who opened the slot         |
| guest | `guest` |          | First frame                                                            |
| relay | `peer`  |          | To the host: the guest arrived, before or after the host               |
| any   | `data`  | `data`   | Base64url bytes without padding, forwarded unchanged to the other side |
| relay | `end`   | `reason` | `expired`, `peerLeft` or `tooLarge`; the relay then closes with `1000` |

- The first frame, within 10 seconds of the upgrade, says which side the
  connection is. A `host` frame's token MUST be a live session of the member
  who opened the slot, from any of their devices.
- A slot admits one host and one guest. A connection that claims a side
  already taken is closed, and the slot carries on.
- Either side may connect first. `data` sent before the other side connects
  is kept for it, within the limits below.
- After the first frame, a side sends only `data`. Frames of a type the
  relay does not know are ignored; `host`, `guest`, `peer` and `end` from a
  client, binary messages, malformed JSON and `data` that is not base64url
  close that connection with `4003`.
- **Limits:** each direction forwards at most 64 frames, each of at most
  256 KiB of decoded bytes, and both directions together at most 2 MiB of
  decoded bytes. The frame that would go over any of them is not forwarded:
  both sides receive `end` with `tooLarge`. A WebSocket message over 3 MiB
  closes its connection.
- **Ending:** a slot ends 10 minutes after it opened (`end` with `expired`
  to both sides), when the member opens another (`expired`), when a frame
  goes over the limits (`tooLarge`), or when either side disconnects or is
  closed for breaking the rules after taking its seat: the other side
  receives `end` with `peerLeft`. The relay forwards the `data` a side sent
  before the slot ended ahead of `end`, so a device may send its last frame
  and disconnect at once. An ended slot is `404 not_found`. A
  connection refused before it took a side ends nothing.
- The relay pings every 30 seconds, and drops a connection that cannot take
  a frame for 10 seconds.

Close codes, besides `1000` after `end`:

| Code | Meaning                                                                             |
| ---- | ----------------------------------------------------------------------------------- |
| 4001 | The `host` token is invalid or expired, or not a session of the slot's member       |
| 4003 | The first frame was not `host` or `guest` in time, or a later frame broke the rules |
| 4004 | The side this connection claimed is taken                                           |

## 7. Recovering with the phrase

A member who lost every device recovers with their recovery phrase
([ADR 0033](../adr/0033-the-recovery-phrase.md), identity §14) and the
address or an invitation link of any one server they were on. Discovery
announces it with the identity feature `recovery`.

The client requests a challenge (§2), then signs, over that one challenge,
the member message (identity §6) with the new device's member key, and the
recover message (identity §14.4) naming that key with the phrase's recovery
key. `POST /api/v1/auth/recover`:

```json
{
  "serverNonce": "…",
  "recoveryKey": "ed25519:…",
  "recoverySignature": "…",
  "key": "ed25519:…",
  "signature": "…",
  "label": "Desktop",
  "signOutDevices": true,
  "newCommitment": "…"
}
```

`label` follows §2. `signOutDevices` is absent or `true` by default.
`newCommitment`, optional, is the commitment (identity §14.3) of a new
phrase. A body that is not valid JSON of this shape is `400 bad_request`
before the challenge is looked up. The server then checks, in this order,
and answers with the first check that fails:

1. the challenge and both signatures (`401 authentication_failed`);
2. the label and `newCommitment`: one that breaks §2's label rules, or a
   `newCommitment` that is not base64url of 32 bytes, is `400 bad_request`;
3. bans: a banned key is `403 banned`;
4. the commitment: the server computes the commitment to `recoveryKey` on
   itself and looks for the member whose phrase **in effect** has it
   (chat.md §14). No such member is `401 authentication_failed`, with the
   same body as a wrong signature. A commitment that is unknown, removed,
   replaced, or only pending all find nothing: the lookup is one query that
   reads every row whatever the answer, so neither the response nor its
   timing tells these cases apart;
5. the key, as enrolling treats it (§5): a key of that member is kept and
   signs in; a key of another member, or one revoked from another member,
   is `409 key_in_use`; any other key, and one revoked from that member, is
   added with `enrolledVia: recoveryPhrase` and a new device id;
6. `newCommitment`, if any: one that another member has, in effect or
   pending, is `409 key_in_use` (chat.md §14).

In one transaction with the session, the server records `deviceAdded` with
the detail `recoveryPhrase` for a key it added and `memberRecovered` with
the detail `phrase` (chat.md §4), cancels the member's pending change, if
any, revokes every other key of the member when `signOutDevices` is true,
each recorded as `deviceRevoked` with the member as actor, and with
`newCommitment` replaces the phrase at once, recorded as `recoveryReplaced`:
the recover message proves the old phrase. A refused recovery changes
nothing.

Response: the `Session` of §2, whose `member` is the existing member, plus
`snapshot`, the sealed snapshot (identity §14.6) as a device last stored it,
base64url, when there is one. The client opens it with the recovery box
key, then recovers on every server it lists.

Then the member's connections receive `recoveryUpdated` and
`devicesUpdated` (realtime.md §1). Signing out the other keys closes all of
the member's connections with `4009` and removes the member's voice
participant, as a recovery link does (§5).

`POST /auth/recover` shares the sign-in limit per client address (§3). Using
the phrase reveals the recovery key to this server, so the client offers a
new phrase at once, sent as `newCommitment` here and set with
`PUT /me/recovery` on the member's other servers (ADR 0033).

## 8. Security considerations for enrolling, recovering and pairing

| Who                                | Can                                                                                                                                                                                         | Cannot                                                                                                                                                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A hostile server the person joined | See its own member's keys, labels, device count and activity; refuse or delay sibling messages; occupy a pairing slot it relays, and so abort the pairing                                   | Read or forge sibling messages or pairing traffic, which are sealed end to end (identity §15, §16); learn the person's other servers from them                                                                                               |
| Someone who sees a pairing code    | Occupy the slot, which the comparison of identity §15.2 exposes                                                                                                                             | Search slots: upgrades are limited to 10 a minute per address (§6), against 2⁴⁰ slots that live 10 minutes                                                                                                                                   |
| Someone who guesses codes          | Nothing: a code has 128 random bits, and every refusal looks the same (§5)                                                                                                                  | Tell an unknown code from a used, expired or revoked one                                                                                                                                                                                     |
| Someone who tries phrases          | Nothing: a recovery key is 128 bits of a phrase away, and every refusal of §7 looks the same                                                                                                | Tell an unknown commitment from a removed, replaced or pending one, or learn whether a member has a phrase                                                                                                                                   |
| A persuasive stranger              | Talk an admin into a recovery link (chat.md §12)                                                                                                                                            | Do so unseen: the audit log records the link and the recovery, and the member's remaining devices see the new one in their list                                                                                                              |
| A stolen, unlocked device          | Make device invitations, with the person's confirmation in the app's native dialog that a step-up proof needs (identity §12); ask for a phrase change, which waits seven days (chat.md §14) | Keep them working once the device is revoked: its unused invitations are revoked with it (chat.md §11); set or replace the phrase at once, even by linking a device of its own; outlast a recovery with the phrase, which cancels its change |

Codes are bearer secrets: servers store only their hashes, never log them,
and keep them out of the audit log. The relay logs none of what it forwards.
