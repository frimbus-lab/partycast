# 13. Profile pictures are small blobs

- **Status:** Accepted; collection amended by
  [ADR 0025](0025-file-attachments.md)
- **Date:** 2026-11-27
- **Supersedes:** for profile pictures only, the serving and collection clauses
  of [ADR 0010](0010-data-storage-and-portability.md)

## Context

ADR 0010 says blobs are served with range requests and streamed rather than
buffered, and that unreferenced blobs are collected by a periodic sweep after
a grace period. Both were written with attachments in mind: files of any size,
referenced by messages that may come and go.

Profile pictures are different. The server encodes every one itself, as a PNG
of at most 512 × 512 pixels, so each is at most about a megabyte and usually
far less. Only members reference them, through `members.avatar`, and a
picture is replaced or removed in the same request that stops a member
showing it. Without a sweep, every replaced picture would stay on disk
forever, and a member could fill it by uploading without showing.

## Decision

- A blob records what it is for (`blobs.kind`). Only blobs of kind `avatar`
  can be a member's picture or be served by `GET /avatars/{digest}`, so a
  later kind, such as attachments, is never exposed as a picture.
- Avatars are read whole and served in one response, without range requests.
  The `ETag` and immutable caching of ADR 0010 still apply.
- When a request replaces or removes a member's picture, and no member shows
  the old one any more, the server deletes it at once, record and bytes, in
  that request.
- A member may have at most five uploaded avatars that no member shows.
  Beyond that an upload is refused with `too_many_uploads` until they show
  one. These are the only avatars that are not referenced.
- Attachments and other future blobs keep ADR 0010: streamed, with range
  requests, and collected by the sweep after a grace period. The sweep, when
  it comes, also removes avatars left unreferenced by a crash between the
  database change and the file removal.

## Consequences

- Disk use for pictures is bounded by members × (1 + 5) pictures of at most
  about a megabyte each, without a background job.
- An upload that another member happens to make of the very same bytes, at
  the moment the first copy is deleted, can lose its blob; its `PATCH /me`
  then gets `not_found` and the client uploads again.
- Exports and backups carry every stored blob, unreferenced uploads
  included; they are few and small.
