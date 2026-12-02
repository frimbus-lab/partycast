# 35. The server password

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

The roadmap lists "server password" as an access mode, as in TeamSpeak: a
community shares one password, and anyone who knows it joins without an
invitation. The discovery document already names `password` among the
access modes, and the server reads `access` from its configuration, but
nothing checks a password: a server configured with `password` announces it
and still demands an invitation. The same is true of `request` and `open`.

A shared password is a weak secret: it is written in chats, reused, and
guessable. New members who arrive with an invitation wait for approval in
the welcome channel ([ADR 0024](0024-new-members-wait-in-the-welcome-channel.md)).

## Decision

- **Joining:** `POST /auth/session` accepts `join: { password, nickname }`
  without an invitation. The server checks, in this order: the signature,
  bans, the password, the nickname rules, then nickname uniqueness. So, as
  with invitations (ADR 0021), nobody without the password can probe
  nicknames. A wrong password is `403 password_incorrect`.
- **Role:** people who join with the password get the server's password
  role, `newMember` by default, so they wait in the welcome channel for
  approval. Admins may choose `member` instead.
- **Composition:** the access modes are alternatives, as discovery already
  says: with `invite` and `password` both on, either an invitation or the
  password lets a person in. A password is never asked of someone with an
  invitation.
- **Storage:** the password lives in the database, in a single-row
  `server_secrets` table, as an Argon2id hash (RFC 9106) in PHC string form,
  with memory 19 MiB (m = 19456 KiB), t = 2, p = 1, a 16-byte random salt
  and a 32-byte output: OWASP's minimum for Argon2id, chosen for small
  VPSes. The parameters are part of the stored string, so they can be raised
  later and rehashed on the next correct password. Passwords are 8 to 128
  characters, normalized to NFC before hashing.
- **On or off:** `password` is announced in discovery exactly when a password
  is set. Admins set, change or remove it in Server settings → Access, or the
  host with `partycast-server password set` and `password remove`. Changing
  or removing it affects nobody who already joined. The audit log records
  `passwordSet` and `passwordRemoved`, never the password.
- **Rate limits:** per client address, five wrong passwords in 15 minutes,
  then `429` with `Retry-After`; twenty in a day locks that address out for
  24 hours. There is no global lockout, which would let anyone lock everyone
  out. At most two hashes are computed at once, on a blocking thread outside
  the database lock; beyond that, joins get `503 busy`.
- **Configuration:** `access` in the configuration keeps choosing `invite`.
  Listing `password` there without a password set logs a warning at start
  and is not announced.
- **`request` and `open`.** `request` is the password path without a
  password: anyone with the address may join as a `newMember` and waits in
  the welcome channel for approval, under the same per-address limits.
  `open`, joining as a full member with no approval, is not built: a server
  configured with it refuses to start and says why.

## Alternatives considered

- **The password in the configuration file.** Readable by anyone who reads
  the configuration, and not changeable from the app.
- **Password and invitation together.** A second factor on top of an
  invitation adds little, since invitations are already single-purpose
  secrets.
- **scrypt,** already in the server for archives (ADR 0010). It would work;
  Argon2id is the current recommendation for passwords, and the `argon2`
  crate (MIT or Apache-2.0) is small.

## Consequences

- A password-mode community gets the same approval gate as invitations.
- Peak memory rises by up to 38 MiB while two people join at once.
- Every access mode a server announces is now one it enforces.
