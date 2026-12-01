// Whether an image may be shown (ADR 0025). Servers are untrusted, so the client reads the
// header of the bytes itself, never the server's `mediaType`, `width` or `height`: only
// PNG, JPEG, GIF and WebP, at most `MAX_PREVIEW_BYTES` and `MAX_SIDE` pixels a side and
// `MAX_PIXELS` in all, are decoded. A bomb that claims a small size cannot decode larger,
// because these formats state their size in the header the decoder reads.

export const MAX_PREVIEW_BYTES = 20 * 1024 * 1024;
export const MAX_SIDE = 8192;
export const MAX_PIXELS = 40_000_000;
/** Bytes of a file read to find its header; a JPEG's may follow large metadata. */
export const HEADER_BYTES = 256 * 1024;

export type ImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

export interface ImageHeader {
  readonly type: ImageType;
  readonly width: number;
  readonly height: number;
}

const ascii = (bytes: Uint8Array, at: number, text: string) =>
  [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));

const be16 = (b: Uint8Array, at: number) => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const le16 = (b: Uint8Array, at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const le24 = (b: Uint8Array, at: number) => le16(b, at) | ((b[at + 2] ?? 0) << 16);
const be32 = (b: Uint8Array, at: number) => be16(b, at) * 65536 + be16(b, at + 2);

/** The type and size the first bytes of a file state, if it is one of the four images. */
export function readImageHeader(bytes: Uint8Array): ImageHeader | undefined {
  if (ascii(bytes, 0, '\x89PNG\r\n\x1a\n') && ascii(bytes, 12, 'IHDR')) {
    return header('image/png', be32(bytes, 16), be32(bytes, 20), bytes.length >= 24);
  }
  if (ascii(bytes, 0, 'GIF87a') || ascii(bytes, 0, 'GIF89a')) {
    return header('image/gif', le16(bytes, 6), le16(bytes, 8), bytes.length >= 10);
  }
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) {
    return webp(bytes);
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return jpeg(bytes);
  }
  return undefined;
}

function header(type: ImageType, width: number, height: number, complete: boolean) {
  return complete ? { type, width, height } : undefined;
}

function webp(bytes: Uint8Array): ImageHeader | undefined {
  if (ascii(bytes, 12, 'VP8 ') && bytes[23] === 0x9d && bytes[24] === 0x01) {
    return header(
      'image/webp',
      le16(bytes, 26) & 0x3fff,
      le16(bytes, 28) & 0x3fff,
      bytes.length >= 30,
    );
  }
  if (ascii(bytes, 12, 'VP8L') && bytes[20] === 0x2f) {
    const bits = le16(bytes, 21) | (le16(bytes, 23) * 65536);
    const width = (bits & 0x3fff) + 1;
    const height = (Math.floor(bits / 16384) & 0x3fff) + 1;
    return header('image/webp', width, height, bytes.length >= 25);
  }
  if (ascii(bytes, 12, 'VP8X')) {
    return header('image/webp', le24(bytes, 24) + 1, le24(bytes, 27) + 1, bytes.length >= 30);
  }
  return undefined;
}

/** Walks the segments to the first start-of-frame marker, within the bytes read. */
function jpeg(bytes: Uint8Array): ImageHeader | undefined {
  let at = 2;
  while (at + 9 <= bytes.length) {
    if (bytes[at] !== 0xff) {
      return undefined;
    }
    // Inside the loop's bound, so always a byte.
    const kind = bytes[at + 1] as number;
    if (kind >= 0xc0 && kind <= 0xcf && kind !== 0xc4 && kind !== 0xc8 && kind !== 0xcc) {
      return { type: 'image/jpeg', width: be16(bytes, at + 7), height: be16(bytes, at + 5) };
    }
    const length = be16(bytes, at + 2);
    if (length < 2) {
      return undefined;
    }
    at += 2 + length;
  }
  return undefined;
}

/** Whether an image of `size` bytes with `header` is small enough to decode. */
export function isPreviewable(header: ImageHeader | undefined, size: number): boolean {
  if (!header || size > MAX_PREVIEW_BYTES) {
    return false;
  }
  const { width, height } = header;
  return (
    width >= 1 &&
    height >= 1 &&
    width <= MAX_SIDE &&
    height <= MAX_SIDE &&
    width * height <= MAX_PIXELS
  );
}

/** The header of `blob`, read from its first bytes. */
export async function headerOf(blob: Blob): Promise<ImageHeader | undefined> {
  const head = await blob.slice(0, HEADER_BYTES).arrayBuffer();
  return readImageHeader(new Uint8Array(head));
}
