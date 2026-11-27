// Small font files for tests, built byte by byte: a `name` table with a family name, in
// a TrueType or OpenType wrapper, or compressed into WOFF2 behind other tables.

import { brotliCompressSync } from 'node:zlib';

/** A `name` table with `family` as the family (1) and, if given, typographic family (16). */
export function nameTable(family: string, typographic?: string): Uint8Array {
  const names = [[1, family], ...(typographic ? [[16, typographic]] : [])] as const;
  const encoded = names.map(([, text]) => utf16be(String(text)));
  const header = 6 + names.length * 12;
  const table = new Uint8Array(header + encoded.reduce((sum, bytes) => sum + bytes.length, 0));
  const data = new DataView(table.buffer);
  data.setUint16(2, names.length);
  data.setUint16(4, header);
  let offset = 0;
  names.forEach(([id], index) => {
    const record = 6 + index * 12;
    const bytes = encoded[index] ?? new Uint8Array();
    for (const [field, value] of [
      [0, 3],
      [2, 1],
      [4, 0x409],
      [6, id],
      [8, bytes.length],
      [10, offset],
    ]) {
      data.setUint16(record + (field as number), value as number);
    }
    table.set(bytes, header + offset);
    offset += bytes.length;
  });
  return table;
}

function utf16be(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length * 2);
  const data = new DataView(bytes.buffer);
  for (let index = 0; index < text.length; index += 1) {
    data.setUint16(index * 2, text.charCodeAt(index));
  }
  return bytes;
}

/** A TrueType (`\0\1\0\0`) or OpenType (`OTTO`) file holding only `name`. */
export function sfntFont(name: Uint8Array, flavor: 'ttf' | 'otf' = 'ttf'): Uint8Array {
  const file = new Uint8Array(28 + name.length);
  const data = new DataView(file.buffer);
  data.setUint32(0, flavor === 'ttf' ? 0x0001_0000 : 0x4f54_544f);
  data.setUint16(4, 1);
  file.set(new TextEncoder().encode('name'), 12);
  data.setUint32(20, 28);
  data.setUint32(24, name.length);
  file.set(name, 28);
  return file;
}

/** A WOFF2 file: a `head` table and a custom-tagged one before `name`, all compressed. */
export function woff2Font(name: Uint8Array): Uint8Array {
  const head = new Uint8Array(54).fill(1);
  const custom = new Uint8Array(3).fill(2);
  const directory = [
    0x01,
    54, // head, null transform, 54 bytes
    0x3f,
    ...new TextEncoder().encode('Zzzz'),
    3, // a custom tag, 3 bytes
    0x05,
    ...base128(name.length), // name
  ];
  const stream = brotliCompressSync(new Uint8Array([...head, ...custom, ...name]));
  const file = new Uint8Array(48 + directory.length + stream.length);
  const data = new DataView(file.buffer);
  file.set(new TextEncoder().encode('wOF2'), 0);
  data.setUint32(4, 0x0001_0000);
  data.setUint32(8, file.length);
  data.setUint16(12, 3);
  data.setUint32(16, 12 + 48 + head.length + custom.length + name.length);
  data.setUint32(20, stream.length);
  file.set(directory, 48);
  file.set(stream, 48 + directory.length);
  return file;
}

function base128(value: number): number[] {
  const bytes = [value & 0x7f];
  for (let rest = value >> 7; rest > 0; rest >>= 7) {
    bytes.unshift((rest & 0x7f) | 0x80);
  }
  return bytes;
}
