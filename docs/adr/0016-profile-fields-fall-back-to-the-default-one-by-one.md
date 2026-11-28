# 16. Profile fields fall back to the default one by one

- **Status:** Accepted
- **Date:** 2026-11-27
- **Supersedes:** the clauses "Joining a server pre-fills the nickname" and "Each
  server either follows the default or has its own nickname and picture" of
  [ADR 0011](0011-the-client-is-the-users-home.md)

## Context

ADR 0011 gives the client a default profile and lets each server either
follow it or have its own nickname and picture. The first implementation
made that a choice per server. A server was its own unless the person chose
otherwise, so a new picture never reached a server whose nickname differed
from the default.

The owner decided otherwise on 2026-11-27: "If no custom value provided >
default value. When connecting to a new server a user should be able to
configure profile picture, username and so on. If any field is not provided
we use the default."

## Decision

- Each profile field (nickname, picture, and any added later) is, for each
  server, either custom or the default. Fields resolve independently: a
  custom nickname does not keep the picture from following the default.
- A custom value is the server's to keep; the client records only which
  fields are custom. A change to the default reaches every server where
  that field is not custom.
- Joining asks for each field, each optional. A field left empty uses the
  default; one filled in is custom for that server, unless it is the default.
  The server needs a nickname, so without a default the person types one,
  and may keep it as the default. A picture chosen when joining is sent once
  the server is joined, tried again while the server is busy or out of
  reach; if the server refuses it, the picture follows the default, and the
  person is told.
- Each server's profile dialog shows every field: the default it follows,
  or the custom value. A custom field can be reset to follow the default
  again, one field at a time.
- Servers joined before this decision did not record which fields were
  custom. A field is taken as custom when the server shows something the
  person chose: a nickname typed when joining that differs from the
  default, or a picture. Every other field follows the default. Nothing the
  server shows is replaced or removed because the client has no record of
  it.
- When the client's record of a server is damaged, every field of that
  server is custom: what the server shows stays.
- The default of each field is sent only while it can be trusted. When the
  settings could not be read or come from a newer version after a
  downgrade, every default field is marked unconfirmed; when only a default
  field was damaged, or is missing from a version that always wrote it,
  that field alone is. A damaged server record marks no field: that server
  already keeps every field its own. Losing the servers' records as a whole
  marks every field, as a server whose picture was its own could otherwise
  be taken for one that follows the default. The mark is kept across
  launches until the person saves that field, or keeps it as it is from My
  Profile, which names each field marked and says what keeping an empty
  one means.
- While a field is unconfirmed, its default is sent to no server, including
  servers joined or first seen meanwhile, and the join form and each
  server's profile dialog say that the default is paused. The other field
  goes on as usual. Servers joined or first seen meanwhile are still
  recorded, and a picture the person chose for a server when joining it is
  still sent.

## Consequences

- Servers joined earlier keep what they show; only those without a picture
  get the default picture, and a nickname reaches them only where it was
  the default.
- Lost or damaged settings never change what servers show. After them, the
  person keeps or sets each lost default field before it reaches any server;
  a field that was not lost keeps reaching them.
- Each new field needs a default, a custom state on each server, and a place
  in the join form and the profile dialog.
