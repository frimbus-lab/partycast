# Profiles

**Status:** Draft, frozen with protocol v1.
**Types:** [`crates/protocol/src/profile.rs`](../../crates/protocol/src/profile.rs),
generated into [`packages/protocol`](../../packages/protocol).
**Endpoints:** [`openapi.json`](openapi.json), generated from the server.
**Decisions:** [ADR 0010](../adr/0010-data-storage-and-portability.md) (blobs) and
[ADR 0011](../adr/0011-the-client-is-the-users-home.md) (the client is the
user's home).

A member shows a nickname and, optionally, a picture in each community. The
client keeps the person's default profile and applies it when joining; each
server keeps only what its members show there. Every endpoint here is under
`/api/v1` and requires a session ([`joining.md`](joining.md) §2). Errors use
the body and codes of [`joining.md`](joining.md) §3, plus the codes below. The
key words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119.

## 1. Pictures

`POST /avatars` takes the image itself as the body, sent with an `image/*`
content type; any other content type is refused (`415`). Before reading the
body, the server checks that it has a decode slot free (`503 busy` with
`Retry-After` otherwise), that the member has fewer than five uploaded
pictures that no member shows (`409 too_many_uploads` otherwise), and the
member's upload allowance (`429`). A refused request spends no allowance.
The server then:

1. refuses a body over 5 MiB (`413`);
2. reads the format from the first bytes, never from the content type, and
   refuses anything but PNG, JPEG and WebP (`415`);
3. decodes it only within 2048 × 2048 pixels and a fixed memory budget,
   checking the dimensions from the header before decoding pixels (`413`
   beyond them, `400` if it does not decode);
4. turns it upright as its EXIF orientation says, crops the centre square,
   scales it to at most 512 pixels a side, and encodes a new PNG. Nothing
   else of the upload is kept: no metadata, no colour profile, no trailing
   bytes.

The PNG is stored as a blob of kind `avatar` under its SHA-256
([`data.md`](data.md) §1). The response, `201`, is
`{ "avatar": <digest>, "size": <pixels> }`. Uploading the same picture again
returns the same digest.

`GET /avatars/{digest}` returns a stored picture as `image/png`. A digest
names the same bytes forever, so the response carries the digest as its
`ETag` and `Cache-Control: private, max-age=31536000, immutable`, and an
`If-None-Match` with that `ETag` gets `304`. Digests that are not stored
avatars are `404`; blobs of other kinds are never served as pictures.

## 2. Changing one's profile

`GET /me` returns the signed-in member. `PATCH /me` with
`{ "nickname"?: string, "avatar"?: <digest> }` changes only what is present:

- `nickname` follows the nickname rules of [`joining.md`](joining.md) §2, and
  is stored normalized. One that matches another member's nickname
  ([`chat.md`](chat.md) §1) is `409 nickname_taken`; a member may change the
  case or accents of their own. A change is recorded in the audit log as
  `memberRenamed`, with the former nickname as `detail`
  ([`chat.md`](chat.md) §4).
- `avatar` is a digest from `POST /avatars`. A value that is not a digest,
  `null` included, is a `bad_request`; a digest of no stored avatar is
  `not_found`.

`DELETE /me` leaves the server: the member is deleted as [`chat.md`](chat.md)
§9 describes, and answers `204`. The last owner cannot leave
(`403 last_owner`). The invitations a member made stay usable after they
leave.

`DELETE /me/avatar` removes the picture. Both return the member as stored.
When something changed, every connected member, the changed one included,
receives `memberUpdated` with it ([`realtime.md`](realtime.md)); a request
that changes nothing is answered without an event.

A picture that is replaced or removed, and that no member shows any more and
is not the server's icon ([`chat.md`](chat.md) §8), is deleted with its blob. Pictures that were uploaded and never shown stay
until the member shows one of them; the limit of §1 keeps them few.

`Member.avatar` is the digest of the member's picture, or absent. A client
without the picture, or with a member that has none, shows initials.

## 3. Errors

| Status | `error`            | Meaning                                                          |
| ------ | ------------------ | ---------------------------------------------------------------- |
| 400    | `invalid_image`    | The upload claims a supported format but does not decode         |
| 400    | `invalid_nickname` | The nickname breaks the rules of joining §2                      |
| 400    | `bad_request`      | `avatar` is not a digest, or the upload broke off                |
| 404    | `not_found`        | No stored avatar has that digest                                 |
| 409    | `nickname_taken`   | Another member's nickname matches (chat.md §1)                   |
| 409    | `too_many_uploads` | Five uploaded pictures are not shown; show one first             |
| 413    | `invalid_image`    | Over 5 MiB, or over 2048 pixels on a side                        |
| 415    | `invalid_image`    | Not sent as `image/*`, or not PNG, JPEG or WebP                  |
| 429    | `rate_limited`     | Too many uploads or changes; retry after `Retry-After`           |
| 503    | `busy`             | The server is decoding other pictures; retry after `Retry-After` |

## 4. Clients

Each profile field (the nickname, the picture, and any added later) is, for
each server, either custom or the client's default
([ADR 0016](../adr/0016-profile-fields-fall-back-to-the-default-one-by-one.md),
chosen by the owner on 2026-11-27).

- The client stores a default nickname and a default picture, cropped to a
  square and scaled to 512 pixels.
- Fields resolve independently. A custom field shows what the person set for
  that server; every other field shows the default, and each change of the
  default is sent to every server where that field is not custom, once, one
  change at a time, and only while the field is still not custom when its
  request is sent.
- Joining asks for each field, each optional. A field left empty uses the
  default, which the form shows in its place; one filled in is custom for
  that server. Without a default nickname the person MUST type one, as the
  server needs it (joining §2), and may keep it as the default. A typed
  nickname equal to the default follows the default. A picture chosen when
  joining is checked and cropped as the default is, and sent once the
  server is joined; it is tried again while the server is busy or out of
  reach, a few times. If the server refuses it, the picture follows the
  default; if it still could not be sent, it stays the server's own. Either
  way the person is told.
- A server's profile can be changed field by field: a field can be made
  custom, or reset to follow the default again.
- A server joined before fields had defaults has no record of which were
  custom. Its nickname, typed when joining, is custom if it is not empty and
  differs from the default; its picture, if it has one, is custom. Every
  other field follows the default. A client MUST NOT replace or remove what
  a server shows because it has no record of it.
- When the client's record of a server is damaged, every field of that
  server is custom.
- A client MUST NOT send the default of a field while it cannot be trusted:
  every field, when its settings could not be read or come from a newer
  version; one field, when that field was damaged or is missing from a
  version that always wrote it. A damaged server record makes no field
  untrusted; losing every server's record at once makes both untrusted. The client keeps that state for each field until the person
  saves the field or keeps it as it is, says which fields are in it, and
  sends their defaults to no server, including servers joined or first seen
  meanwhile. A picture the person chose for a server when joining it is
  still sent, unless a picture chosen in the server's profile dialog
  replaces it first.
- What a client sends to one server, the default or a change from its
  profile dialog, goes one request at a time, so the last one the person
  made is the one the server keeps.
- A client retries `busy` and `rate_limited` after a delay, and tells the
  person when a change of the default could not be sent.
- When a server refuses the default nickname as `nickname_taken`, the
  client sends it again only after the default changes, and tells the person
  that this server already has someone by that name, so they can set a
  custom nickname there.
- Clients MUST treat pictures as untrusted: decode them only as images, and
  never render them as anything else.
