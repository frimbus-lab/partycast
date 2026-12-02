# 25. File attachments

- **Status:** Accepted
- **Date:** 2026-12-01
- **Supersedes:** for attachments only, the clauses of
  [ADR 0010](0010-data-storage-and-portability.md) that re-encode uploaded
  images and make thumbnails
- **Amends:** the collection clauses of
  [ADR 0013](0013-profile-pictures-are-small-blobs.md)

## Context

Version 1.0 lists attachments under Text, and Phase 8 "attachments with
previews". ADR 0010 already put files in a content-addressed `blobs/` store
with their metadata in SQLite, and promised a sweep for blobs nothing
references (issue #4). ADR 0013 made profile pictures the first, special,
blob kind.

Attachments differ from pictures in every way that matters for safety and
cost. They are any file, up to tens of megabytes, sent by people the
reader may not know, to a desktop app whose renderer treats every server as
untrusted (ADR 0008). The server runs in 50 MB of memory when idle, often on
a small VPS with a small disk, and the host pays for that disk.

## Decision

### Upload first, then send

- A file is uploaded on its own, to the channel it is for:
  `POST /channels/{id}/attachments?name=<file name>`, with the file as the
  raw body. The server answers `201` with an `Attachment`: an id, the name,
  the size, the media type it found, and the dimensions of an image.
- The attachment is then **pending**. A message binds it when it is sent:
  `SendMessage.attachments` lists up to the configured number of ids. Only
  its uploader can bind it, only in the channel it was uploaded to, and only
  once. Anything else is `400 invalid_attachment`.
- Uploading separately lets the client show progress per file, cancel one,
  and retry one without resending the others; it keeps message sending a
  small JSON request that the offline queue can retry; and it lets the
  server check the channel before it accepts a byte.
- A message with attachments may have empty content. A message without
  them follows the existing rules (chat.md §3).
- A pending attachment nobody sends is deleted after 24 hours. Its uploader
  may delete it earlier, which is what the client does when a file is
  removed from the composer. A member may have at most twice the per-message
  limit of pending attachments; beyond that an upload is
  `409 too_many_uploads`.

### Limits, configured by the host

```toml
[attachments]
max_file_size = 25            # MiB per file; 0 turns uploads off
max_files_per_message = 10    # 1 to 20
quota = 10240                 # MiB for all attachments on the server
```

- Unknown keys are errors, as everywhere in the configuration.
- `GET /server` reports `maxFileSize` and `maxFilesPerMessage`, so clients
  refuse a file that is too large before uploading it. A server without them
  has no attachments, and clients offer none.
- The quota counts each stored attachment blob once; profile pictures do
  not count. An upload that would pass it is `507 storage_full`, which the
  client explains as something to ask the host about.
- Uploads are rate limited per member (10 at once, then one every 6
  seconds), at most 8 stream to disk at once (`503 busy` beyond), and
  downloads per member (60 at once, then 4 a second).

### The server establishes the type

- The client's `Content-Type` and the file's extension are ignored. The
  server reads the first bytes as they stream in and names the type from a
  fixed table of signatures: PNG, JPEG, GIF, WebP, PDF, ZIP, gzip, 7z, MP4,
  QuickTime, WebM/Matroska, Ogg, MP3, WAV and FLAC. A file that is all valid
  UTF-8 without NUL characters, and does not begin with `<`, is
  `text/plain`. Everything else, markup such as HTML and SVG included, is
  `application/octet-stream`.
- Every type is accepted; the table only decides how a file is labelled
  and served. For the four image types the server reads the dimensions from
  the header, without decoding pixels.
- Files are stored as sent. ADR 0010 asked the server to re-encode images
  to remove metadata and to make thumbnails. For attachments that would mean
  decoding images of up to 25 MiB on the server, which the memory budget
  cannot afford, and would silently change the file a person chose to send.
  So the server does neither: clients decode previews themselves, within
  bounds (below), and stripping metadata such as GPS positions is left to a
  later client feature. Profile pictures keep being re-encoded.

### Serving files safely

`GET /attachments/{id}` serves a file to members who may see it:

- the uploader, while it is pending; afterwards, every member who sees the
  message's channel. So a new member (ADR 0024) gets only the welcome
  channel's files. Any other id is `404 not_found`, exactly like an id that
  does not exist.
- `Content-Disposition: attachment` with the file name, except for PNG,
  JPEG, GIF and WebP whose dimensions the server read, which are `inline`;
  `Content-Type` is the type the server found, never one a client sent, and
  never HTML or SVG; `X-Content-Type-Options: nosniff`;
  `Content-Security-Policy: default-src 'none'; sandbox`; the digest as the
  `ETag`; `Cache-Control: private, max-age=31536000, immutable`; and single
  byte ranges.
- Files are streamed from disk in chunks, never read whole into memory, and
  so are uploads: the server hashes and counts bytes as it writes them to a
  temporary file, stops at the size limit or the quota, and moves the file
  into `blobs/` under its digest.

### File names are untrusted text

The server keeps the last path segment of the name it is given, removes
control and format characters (bidirectional overrides included), replaces
`<>:"/\|?*` with `_`, trims spaces and dots at both ends, prefixes Windows
device names such as `CON` with `_`, and keeps at most 128 characters; an
empty result is `file`. Clients apply the same rule again before a save
dialog, since a server may not.

### Deleting and editing

- Editing a message changes its text only; its attachments stay. A message
  with attachments may be edited to empty text.
- Deleting a message deletes its attachments. A blob that no attachment
  references any more is deleted at once, record and bytes, in the same
  database call.
- `DELETE /attachments/{id}` removes one file: its uploader's while pending,
  an author's own from their message, and moderators' from anyone's
  message. A moderator removing someone else's file is recorded in the audit
  log as `attachmentDeleted`, with the attachment as the target and the
  author's id as the detail. Removing the last file of a message without
  text deletes the message.

### Storage, the sweep and archives

- Each attachment is a row in a new `attachments` table (id, digest, name,
  channel, message, uploader, time) that references a blob of the new kind
  `attachment`. Two uploads of the same bytes share one blob.
- The sweep (issue #4) runs at start and every hour, holding the database
  so it never races an upload, and removes: pending attachments older than
  24 hours; blob records nothing references (an `attachment` blob no
  attachment uses; an `avatar` nothing shows whose uploader is gone, which
  only a crash leaves); and files in `blobs/` that have no record and have
  not changed for an hour, which a crash between writing a file and
  recording it leaves.
- Profile pictures are now written and recorded in one database call too,
  and an avatar that an attachment shares bytes with is never deleted
  while the attachment uses it.
- Backups, `export` and `import` carry every blob in `blobs/`, as before, so
  attachments travel with the community; the sweep keeps unreferenced files
  out of them once their grace period ends.

### The desktop client

- The composer takes files from an attach button, the clipboard and
  drag-and-drop, uploads each at once with progress, and sends the message
  when every upload has finished. Removing a file cancels its upload and
  deletes it on the server. Files stay in the renderer's memory with the
  draft, never on disk, and uploading needs a connection: while offline,
  files wait in the composer and upload when it is back. A sent message
  joins the offline queue like any other, since its files are already on
  the server.
- Previews are fetched with the session from the server's own origin, which
  the network allowlist already permits: nothing is widened. The renderer
  reads the image header itself and shows an image only if it is PNG, JPEG,
  GIF or WebP, at most 20 MiB, at most 8192 pixels a side and 40 megapixels,
  so a hostile server cannot make it decode a bomb.
- Saving goes through the preload bridge: the main process checks that the
  origin is a joined server and the id is a number, sanitizes the name,
  asks where to save it in a native dialog, and streams the file to disk
  through the app's session, so the allowlist applies. Nothing is opened or
  run; the renderer never navigates.

## Consequences

- Hosts get a disk budget they set, and members get a plain message when it
  is full.
- Previews cost the client a download of the whole image, since there are
  no thumbnails; the 20 MiB bound keeps that finite. Thumbnails, and
  removing photo metadata, can come later without changing the protocol.
- Clients that predate attachments ignore them, and show an empty message
  where a message has files and no text.
- Link previews, which need SSRF protection, stay out of scope.
