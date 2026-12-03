// `c32`: Crockford base32 (identity §10), for pairing slots.

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Unpadded Crockford base32 in uppercase. */
export function crockford(bytes: Uint8Array): string {
  const bits = [...bytes].map((byte) => byte.toString(2).padStart(8, '0')).join('');
  const symbols = Array.from({ length: Math.ceil(bits.length / 5) }, (_, at) =>
    Number.parseInt(bits.slice(at * 5, at * 5 + 5).padEnd(5, '0'), 2),
  );
  return symbols.map((symbol) => ALPHABET[symbol]).join('');
}

/**
 * Decodes `text` into exactly `length` bytes: any case, `I` and `L` as `1`, `O` as `0`, and
 * `-` and spaces ignored. The unused bits of the last symbol must be zero.
 */
export function decodeCrockford(text: string, length: number): Uint8Array | undefined {
  const symbols = text
    .replace(/[- ]/g, '')
    .replace(/[a-z]/g, (letter) => letter.toUpperCase())
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  if (!/^[0-9A-HJKMNP-TV-Z]*$/.test(symbols) || symbols.length !== Math.ceil((length * 8) / 5)) {
    return undefined;
  }
  const bits = [...symbols].map((s) => ALPHABET.indexOf(s).toString(2).padStart(5, '0')).join('');
  if (/1/.test(bits.slice(length * 8))) {
    return undefined;
  }
  return Uint8Array.from({ length }, (_, at) => Number.parseInt(bits.slice(at * 8, at * 8 + 8), 2));
}
