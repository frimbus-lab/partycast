const BASE32_LOWER = 'abcdefghijklmnopqrstuvwxyz234567';

/** RFC 4648 base32, lowercase alphabet, no padding. */
export function base32Lower(bytes: Uint8Array): string {
  let output = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    // Stryker disable next-line EqualityOperator: a five-bit group left over is emitted later, in order
    while (bits >= 5) {
      bits -= 5;
      output += BASE32_LOWER[(buffer >>> bits) & 31];
    }
  }
  if (bits > 0) {
    output += BASE32_LOWER[(buffer << (5 - bits)) & 31];
  }
  return output;
}

export function isBase32Lower(text: string): boolean {
  return /^[a-z2-7]*$/.test(text);
}

/** True if `text` is canonical lowercase base32 of exactly `length` bytes. */
export function isBase32LowerOf(text: string, length: number): boolean {
  if (!isBase32Lower(text) || text.length !== Math.ceil((length * 8) / 5)) {
    return false;
  }
  const unused = (5 - ((length * 8) % 5)) % 5;
  return (BASE32_LOWER.indexOf(text.charAt(text.length - 1)) & ((1 << unused) - 1)) === 0;
}

export function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

/** Decodes unpadded base64url, returning `undefined` unless it is canonical and `length` bytes. */
export function decodeBase64url(text: string, length: number): Uint8Array | undefined {
  // Fails fast; the round-trip comparison below also rejects every other character.
  // Stryker disable next-line ConditionalExpression,BlockStatement,Regex: equivalent to the round trip
  if (!/^[A-Za-z0-9_-]*$/.test(text)) {
    return undefined;
  }
  const bytes = Buffer.from(text, 'base64url');
  if (bytes.length !== length || base64url(bytes) !== text) {
    return undefined;
  }
  return new Uint8Array(bytes);
}

/** Decodes unpadded base64url of any length, returning `undefined` unless it is canonical. */
export function decodeBase64urlAny(text: string): Uint8Array | undefined {
  // Buffer skips characters outside the alphabet, so only canonical text round-trips.
  const bytes = Buffer.from(text, 'base64url');
  return base64url(bytes) === text ? new Uint8Array(bytes) : undefined;
}

/** Parses UTF-8 JSON, returning `undefined` for invalid UTF-8 or JSON. */
export function parseJson(bytes: Uint8Array): unknown {
  // An empty catch block returns undefined too.
  // Stryker disable BlockStatement
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
  // Stryker restore BlockStatement
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
