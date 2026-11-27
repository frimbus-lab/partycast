// What a picture file says about itself, read from its first bytes only: the format by
// its magic bytes, and its dimensions from the header. The main process never decodes
// pixels; the sandboxed renderer does, and only for a file that passed these checks.

export type PictureFormat = 'png' | 'jpeg' | 'webp';

export interface PictureHeader {
  readonly format: PictureFormat;
  readonly width: number;
  readonly height: number;
}

export const PICTURE_TYPES: Readonly<Record<PictureFormat, string>> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

/** The format `bytes` begin with, if it is one PartyCast takes. */
export function pictureFormat(bytes: Uint8Array): PictureFormat | undefined {
  if (bytes.length >= 8 && ascii(bytes, 1, 3) === 'PNG' && bytes[0] === 0x89) {
    return 'png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  return ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP' ? 'webp' : undefined;
}

/** The format and dimensions in `bytes`' header, or `undefined` if it has none to read. */
export function pictureHeader(bytes: Uint8Array): PictureHeader | undefined {
  const format = pictureFormat(bytes);
  const size =
    format === 'png'
      ? pngSize(bytes)
      : format === 'jpeg'
        ? jpegSize(bytes)
        : format === 'webp'
          ? webpSize(bytes)
          : undefined;
  return format && size && size[0] > 0 && size[1] > 0
    ? { format, width: size[0], height: size[1] }
    : undefined;
}

type Size = readonly [width: number, height: number];

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** The IHDR chunk, which a PNG must start with. */
function pngSize(bytes: Uint8Array): Size | undefined {
  if (bytes.length < 24 || ascii(bytes, 12, 4) !== 'IHDR') {
    return undefined;
  }
  const data = view(bytes);
  return [data.getUint32(16), data.getUint32(20)];
}

/** Start-of-frame markers: SOF0 to SOF15, except DHT (C4), JPG (C8) and DAC (CC). */
const isFrameStart = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/** Markers without a length: TEM, RST0 to RST7 and SOI. */
const isStandalone = (marker: number) => marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8);

/**
 * The first start-of-frame segment, found by walking the segments from SOI. A marker
 * may be preceded by any number of 0xFF fill bytes.
 */
function jpegSize(bytes: Uint8Array): Size | undefined {
  const data = view(bytes);
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) {
      return undefined;
    }
    const marker = data.getUint8(at + 1);
    if (isFrameStart(marker)) {
      return [data.getUint16(at + 7), data.getUint16(at + 5)];
    }
    at += marker === 0xff ? 1 : isStandalone(marker) ? 2 : 2 + data.getUint16(at + 2);
  }
  return undefined;
}

/** The first chunk of a WebP: lossy (`VP8 `), lossless (`VP8L`) or extended (`VP8X`). */
function webpSize(bytes: Uint8Array): Size | undefined {
  if (bytes.length < 30) {
    return undefined;
  }
  const data = view(bytes);
  const chunk = ascii(bytes, 12, 4);
  if (chunk === 'VP8 ') {
    return [data.getUint16(26, true) & 0x3fff, data.getUint16(28, true) & 0x3fff];
  }
  if (chunk === 'VP8L') {
    const bits = data.getUint32(21, true);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  if (chunk === 'VP8X') {
    const width = data.getUint16(24, true) + (data.getUint8(26) << 16) + 1;
    const height = data.getUint16(27, true) + (data.getUint8(29) << 16) + 1;
    return [width, height];
  }
  return undefined;
}
