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
  "join": { "invitation": "mfrggzdfmztwq2lk", "nickname": "Ana" }
}
```

`signature` is the member's signature over the member message. `join` is
optional: a key that already belongs to a member signs in and `join` is
ignored; any other key becomes a new member with the role the invitation
grants. Nicknames are trimmed and MUST be 1 to 32 characters, at least one
of them visible, with no control, format or other invisible characters
(zero-width joiners and variation selectors inside emoji are allowed), nor
the Braille pattern blank U+2800, which renders as nothing.
[`test-vectors/names-v1.json`](test-vectors/names-v1.json) lists the exact
white space, invisible and joiner characters, with example names; the server
and the desktop client test against it.

A body that is not valid JSON of this shape is rejected with `bad_request`
before the challenge is looked up, so it does not use the challenge.

A key that is banned is refused with `banned`, with or without `join`. A
join whose nickname matches another member's (chat.md §1) is refused with
`nickname_taken`, and does not use the invitation: the client asks for
another nickname.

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

| Status | `error`                 | Meaning                                                           |
| ------ | ----------------------- | ----------------------------------------------------------------- |
| 400    | `bad_request`           | The body is malformed; `message` says how                         |
| 400    | `invalid_nickname`      | The nickname breaks the rules above                               |
| 401    | `authentication_failed` | The challenge or signature was rejected; request a new challenge  |
| 401    | `unauthorized`          | The session token is missing, unknown or expired                  |
| 403    | `not_a_member`          | The key is valid but not a member; join with an invitation        |
| 403    | `invitation_invalid`    | The invitation is unknown, expired, revoked or used up            |
| 403    | `banned`                | The key is banned from this server (chat.md §9)                   |
| 403    | `feature_disabled`      | The host turned off the media feature this needs (voice §6)       |
| 404    | `not_found`             | No such endpoint                                                  |
| 409    | `nickname_taken`        | Another member's nickname matches this one (chat.md §1)           |
| 405    | `bad_request`           | The endpoint does not support the method                          |
| 429    | `rate_limited`          | Too many requests; retry after the `Retry-After` header's seconds |
| 500    | `internal`              | An unexpected server error; details are in the server log         |
| 503    | `busy`                  | Too many sign-ins in progress; retry later                        |

`authentication_failed` covers every verification failure, as identity §7
requires.

Servers rate-limit sign-in and landing pages per client address, and changes
per member. A
`429` response carries `Retry-After` in seconds; clients wait at least that
long before retrying.
