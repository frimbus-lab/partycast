// Checking a font file before the app keeps it (ADR 0011): its magic bytes must say WOFF2,
// TrueType or OpenType, it must fit the size limit, and its `name` table must give a
// family name the app can show. Nothing else in the file is trusted or used here; the
// renderer's font engine (Chromium's OTS sanitizer) checks the rest when it loads it.

import { brotliDecompressSync, constants } from 'node:zlib';

export const MAX_FONT_BYTES = 10 * 1024 * 1024;

import type { FontFormat, FontProblem } from '../../shared/fonts';

export type FontCheck =
  | { readonly ok: true; readonly format: FontFormat; readonly family: string }
  | { readonly ok: false; readonly problem: Exclude<FontProblem, 'tooMany'> };

/** The format the first four bytes announce, if it is one the app takes. */
export function formatOf(bytes: Uint8Array): FontFormat | undefined {
  const magic = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 4) {
    return undefined;
  }
  const tag = String.fromCharCode(...bytes.subarray(0, 4));
  if (tag === 'wOF2') {
    return 'woff2';
  }
  if (tag === 'OTTO') {
    return 'otf';
  }
  return magic.getUint32(0) === 0x0001_0000 || tag === 'true' ? 'ttf' : undefined;
}

/** Whether the app can keep `bytes` as a font, and its family name. */
export function checkFont(bytes: Uint8Array): FontCheck {
  if (bytes.length > MAX_FONT_BYTES) {
    return { ok: false, problem: 'tooLarge' };
  }
  const format = formatOf(bytes);
  if (!format) {
    return { ok: false, problem: 'notFont' };
  }
  try {
    const name = format === 'woff2' ? woff2NameTable(bytes) : sfntNameTable(bytes);
    const family = name && familyName(name);
    return family ? { ok: true, format, family } : { ok: false, problem: 'noFamily' };
  } catch {
    return { ok: false, problem: 'unreadable' };
  }
}

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The `name` table of a TrueType or OpenType file. */
function sfntNameTable(bytes: Uint8Array): Uint8Array | undefined {
  const data = view(bytes);
  const tables = data.getUint16(4);
  for (let index = 0; index < tables; index += 1) {
    const record = 12 + index * 16;
    if (String.fromCharCode(...bytes.subarray(record, record + 4)) === 'name') {
      const offset = data.getUint32(record + 8);
      const length = data.getUint32(record + 12);
      return checkedSlice(bytes, offset, length);
    }
  }
  return undefined;
}

function checkedSlice(bytes: Uint8Array, offset: number, length: number): Uint8Array {
  if (offset + length > bytes.length) {
    throw new RangeError('Table outside the file');
  }
  return bytes.subarray(offset, offset + length);
}

/** WOFF2's known table tags (WOFF2 §5.1), by index; `name` is 5, `glyf` 10, `loca` 11. */
const KNOWN_TAGS =
  'cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill'
    .match(/.{4}\s?/g)
    ?.map((tag) => tag.slice(0, 4)) ?? [];

/** A WOFF2 `UIntBase128`, and where the next field starts. */
function base128(bytes: Uint8Array, at: number): [value: number, next: number] {
  let value = 0;
  for (let index = 0; index < 5; index += 1) {
    const byte = bytes[at + index];
    if (byte === undefined || (index === 0 && byte === 0x80) || value > 0x01ff_ffff) {
      throw new RangeError('Bad UIntBase128');
    }
    value = value * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      return [value, at + index + 1];
    }
  }
  throw new RangeError('UIntBase128 too long');
}

/**
 * Where `name` sits in a WOFF2 file's decompressed stream, and where the compressed
 * stream starts: the table directory (WOFF2 §5.2) lists each table's length in order.
 */
function woff2Directory(bytes: Uint8Array): { name?: [number, number]; streamStart: number } {
  const tables = view(bytes).getUint16(12);
  let at = 48;
  let offset = 0;
  let name: [number, number] | undefined;
  for (let index = 0; index < tables; index += 1) {
    const flags = bytes[at] ?? 0;
    const custom = (flags & 0x3f) === 0x3f;
    const tag = custom
      ? String.fromCharCode(...bytes.subarray(at + 1, at + 5))
      : KNOWN_TAGS[flags & 0x3f];
    let length: number;
    [length, at] = base128(bytes, at + (custom ? 5 : 1));
    // glyf and loca are transformed at version 0; every other table at any other version.
    const version = flags >> 6;
    if (tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0) {
      [length, at] = base128(bytes, at);
    }
    if (tag === 'name') {
      name = [offset, length];
    }
    offset += length;
  }
  return name ? { name, streamStart: at } : { streamStart: at };
}

/** The `name` table of a WOFF2 file: found in the directory, then in the Brotli stream. */
function woff2NameTable(bytes: Uint8Array): Uint8Array | undefined {
  const data = view(bytes);
  const { name, streamStart } = woff2Directory(bytes);
  // A collection (`ttcf`) holds several fonts; the app takes single fonts only.
  if (!name || data.getUint32(4) === 0x7474_6366) {
    return undefined;
  }
  const stream = brotliDecompressSync(checkedSlice(bytes, streamStart, data.getUint32(20)), {
    maxOutputLength: Math.min(data.getUint32(16), MAX_FONT_BYTES * 4),
    params: { [constants.BROTLI_DECODER_PARAM_LARGE_WINDOW]: 0 },
  });
  return checkedSlice(new Uint8Array(stream), name[0], name[1]);
}

const TYPOGRAPHIC_FAMILY = 16;
const FAMILY = 1;

/** The family name in a `name` table: the typographic family, else the family. */
export function familyName(table: Uint8Array): string | undefined {
  const data = view(table);
  const count = data.getUint16(2);
  const strings = data.getUint16(4);
  const names: { id: number; rank: number; text: string }[] = [];
  for (let index = 0; index < count; index += 1) {
    const record = 6 + index * 12;
    const [platform, encoding, language, id, length, offset] = [0, 2, 4, 6, 8, 10].map((field) =>
      data.getUint16(record + field),
    ) as [number, number, number, number, number, number];
    if (id !== FAMILY && id !== TYPOGRAPHIC_FAMILY) {
      continue;
    }
    const raw = checkedSlice(table, strings + offset, length);
    const text = decodeName(platform, encoding, raw);
    if (text) {
      const english = platform === 3 && language === 0x409;
      names.push({ id, rank: (id === TYPOGRAPHIC_FAMILY ? 0 : 2) + (english ? 0 : 1), text });
    }
  }
  names.sort((a, b) => a.rank - b.rank);
  return names[0]?.text.trim() || undefined;
}

function decodeName(platform: number, encoding: number, raw: Uint8Array): string | undefined {
  if (platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10))) {
    return new TextDecoder('utf-16be').decode(raw);
  }
  // Mac Roman: ASCII is the same, which is all a usable family name needs.
  return platform === 1 && encoding === 0 ? String.fromCharCode(...raw) : undefined;
}
