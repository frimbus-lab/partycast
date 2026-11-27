// The default profile picture: picked from a file by the main process, cropped by the
// renderer, and kept by the main process (ADR 0011). Shared types, limits and checks.

/** A picture file larger than this is refused before anything else. */
export const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
/** Neither side of a picture file may be larger. */
export const MAX_SOURCE_SIDE = 4096;
/** The kept picture is a PNG of exactly this many pixels a side. */
export const PICTURE_SIZE = 512;
/** The kept PNG may be at most this large. */
export const MAX_PICTURE_BYTES = 2 * 1024 * 1024;

export type PictureProblem = 'tooLarge' | 'notPicture' | 'unreadable';

/** A picked picture file: its bytes and media type, for the renderer to crop. */
export type PicturePick =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly type: string }
  | { readonly ok: false; readonly problem: PictureProblem | 'cancelled' };

/** A picture's name: the SHA-256 of its PNG, in lower-case hex (docs/spec/profiles.md). */
export const isDigest = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
