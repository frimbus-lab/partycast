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
  is stored normalized. A change is recorded in the audit log as
  `memberRenamed`, with the former nickname as `detail`
  ([`chat.md`](chat.md) §4).
- `avatar` is a digest from `POST /avatars`. A value that is not a digest,
  `null` included, is a `bad_request`; a digest of no stored avatar is
  `not_found`.

`DELETE /me/avatar` removes the picture. Both return the member as stored.
When something changed, every connected member, the changed one included,
receives `memberUpdated` with it ([`realtime.md`](realtime.md)); a request
that changes nothing is answered without an event.

A picture that is replaced or removed, and that no member shows any more, is
deleted with its blob. Pictures that were uploaded and never shown stay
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
| 409    | `too_many_uploads` | Five uploaded pictures are not shown; show one first             |
| 413    | `invalid_image`    | Over 5 MiB, or over 2048 pixels on a side                        |
| 415    | `invalid_image`    | Not sent as `image/*`, or not PNG, JPEG or WebP                  |
| 429    | `rate_limited`     | Too many uploads or changes; retry after `Retry-After`           |
| 503    | `busy`             | The server is decoding other pictures; retry after `Retry-After` |

## 4. Clients

- The client stores a default nickname and a default picture, cropped to a
  square and scaled to 512 pixels, and offers the nickname when joining a
  server.
- A server follows the default profile only when the person chooses so, or
  when, the first time the client sees it signed in, it already shows the
  default nickname. Every other server, servers joined before the client kept
  a default profile included, keeps its own nickname and picture and is sent
  nothing. A client MUST fail closed: when what was decided for a server is
  lost or damaged, the server keeps its own profile.
- A following server is sent each change of the default once, one change at
  a time, and only while it still follows. A client retries `busy` and
  `rate_limited` after a delay, and tells the person when a change could not
  be sent.
- Clients MUST treat pictures as untrusted: decode them only as images, and
  never render them as anything else.
