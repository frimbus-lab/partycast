// An independent reference for Ed25519 point decoding, following RFC 8032 §5.1.3
// literally (square root by exponentiation), whereas src/point.ts uses Euler's
// criterion. Tests compare the two.

export const P = 2n ** 255n - 19n;
/** Order of the base point. */
export const L = 2n ** 252n + 27742317777372353535851937790883648493n;

/** The eight encodings of points of small order (libsodium's blocklist). */
export const SMALL_ORDER_HEX = [
  '0100000000000000000000000000000000000000000000000000000000000000',
  'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  '0000000000000000000000000000000000000000000000000000000000000000',
  '0000000000000000000000000000000000000000000000000000000000000080',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85',
];

const mod = (a: bigint) => ((a % P) + P) % P;

function pow(base: bigint, exponent: bigint): bigint {
  let result = 1n;
  let b = mod(base);
  for (let e = exponent; e > 0n; e /= 2n) {
    result = e % 2n === 1n ? mod(result * b) : result;
    b = mod(b * b);
  }
  return result;
}

const D = mod(-121665n * pow(121666n, P - 2n));
const SQRT_MINUS_ONE = pow(2n, (P - 1n) / 4n);

/** Whether RFC 8032 decoding of (y, sign) succeeds, i.e. the encoding is canonical and on the curve. */
export function decodes(y: bigint, sign: boolean): boolean {
  if (y >= P) {
    return false;
  }
  const u = mod(y * y - 1n);
  const v = mod(D * y * y + 1n);
  let x = mod(u * pow(v, 3n) * pow(u * pow(v, 7n), (P - 5n) / 8n));
  if (mod(v * x * x) !== u) {
    x = mod(x * SQRT_MINUS_ONE);
    if (mod(v * x * x) !== u) {
      return false;
    }
  }
  return !(x === 0n && sign);
}

/** Little-endian 32-byte encoding of `value`. */
export function littleEndian(value: bigint, length = 32): Uint8Array {
  const hex = value.toString(16).padStart(length * 2, '0');
  return new Uint8Array(Buffer.from(hex, 'hex').reverse());
}

/** Point encoding of `y` with the sign bit set to `sign`. */
export const encodePoint = (y: bigint, sign: boolean): Uint8Array =>
  littleEndian(y | (sign ? 1n << 255n : 0n));
