# 23. The server icon is an avatar blob

- **Status:** Accepted
- **Date:** 2026-11-29
- **Amends:** the collection clauses of
  [ADR 0013](0013-profile-pictures-are-small-blobs.md)

## Context

The owner asked to "define a picture for the server profile". The server's
name is configured by the host and stays so; the picture is the community's
own icon, shown in the server rail, the server header and Server settings.
Member pictures already have a complete pipeline: the server decodes,
crops, scales and re-encodes uploads into PNG blobs of kind `avatar`, serves
them at `GET /avatars/{digest}`, and deletes one as soon as nothing shows it
(ADR 0013).

## Decision

- The icon is an avatar blob. An admin uploads it with `POST /avatars`, the
  same endpoint and limits as a member's picture, then sets it with
  `PATCH /server` and removes it with `DELETE /server/icon`. Members fetch
  it with `GET /avatars/{digest}`.
- `server_profile` holds the icon, as one row. `GET /server` returns it, and
  every member hears `serverUpdated` when it changes. The audit log records
  `serverUpdated` with `icon` as its detail.
- ADR 0013's rules for avatars that nothing shows count the icon as shown:
  an avatar is deleted at once when it stops being a member's picture or the
  icon and is neither, and an uploader's unused uploads exclude the icon.
- The invitation landing page does not show the icon: it is served without
  a session to anyone with a link, and the icon stays behind a session like
  every other picture.

## Consequences

- No new blob kind, endpoint for uploads or image code.
- An admin's upload of an icon counts against their five unused uploads
  until it is set, as a picture does.
- Clients that predate the icon ignore `serverUpdated` and show initials.
