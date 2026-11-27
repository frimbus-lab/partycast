// Picture file headers for tests, built byte by byte: the main process reads only the
// header, so a header is all these files need.

/** A PNG signature and IHDR chunk claiming `width` × `height`. */
export function pngHeader(width: number, height: number, extra = 0): Uint8Array {
  const bytes = new Uint8Array(33 + extra);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  bytes.set(new TextEncoder().encode('IHDR'), 12);
  const data = new DataView(bytes.buffer);
  data.setUint32(16, width);
  data.setUint32(20, height);
  return bytes;
}

/** A JPEG: SOI, an APP0 segment, then a baseline start-of-frame of `width` × `height`. */
export function jpegHeader(width: number, height: number): Uint8Array {
  const app0 = [
    0xff,
    0xe0,
    0x00,
    0x10,
    ...new TextEncoder().encode('JFIF\0'),
    1,
    1,
    0,
    0,
    1,
    0,
    1,
    0,
    0,
  ];
  const sof = [0xff, 0xc0, 0x00, 0x11, 8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3];
  return new Uint8Array([0xff, 0xd8, ...app0, ...sof, ...new Array(9).fill(0)]);
}

/** A WebP whose first chunk is lossy, lossless or extended, for `width` × `height`. */
export function webpHeader(
  kind: 'VP8 ' | 'VP8L' | 'VP8X',
  width: number,
  height: number,
): Uint8Array {
  const bytes = new Uint8Array(40);
  const text = new TextEncoder();
  bytes.set(text.encode('RIFF'), 0);
  bytes.set(text.encode('WEBP'), 8);
  bytes.set(text.encode(kind), 12);
  const data = new DataView(bytes.buffer);
  if (kind === 'VP8 ') {
    data.setUint16(26, width, true);
    data.setUint16(28, height, true);
  } else if (kind === 'VP8L') {
    data.setUint32(21, ((height - 1) << 14) | (width - 1), true);
  } else {
    data.setUint16(24, (width - 1) & 0xffff, true);
    bytes[26] = (width - 1) >> 16;
    data.setUint16(27, (height - 1) & 0xffff, true);
    bytes[29] = (height - 1) >> 16;
  }
  return bytes;
}
