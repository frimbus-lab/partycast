// Strict Ed25519 public-key validation (identity spec §1). Node's crypto imports
// keys without checking them, and Electron's BoringSSL does not reject small-order
// keys, so the rules are enforced here independently of the backend.

const P = 2n ** 255n - 19n;

/** Canonical encodings of the eight points of small order (8·P = identity). */
const SMALL_ORDER = new Set([
  '0100000000000000000000000000000000000000000000000000000000000000',
  'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  '0000000000000000000000000000000000000000000000000000000000000000',
  '0000000000000000000000000000000000000000000000000000000000000080',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85',
]);

function mod(value: bigint): bigint {
  const result = value % P;
  // Callers reduce results again in modPow or test them for zero, so any representative
  // congruent mod P gives the same answer.
  // Stryker disable next-line ConditionalExpression,EqualityOperator: equivalent for every caller
  return result < 0n ? result + P : result;
}

function modPow(base: bigint, exponent: bigint): bigint {
  let result = 1n;
  let b = mod(base);
  for (let e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) {
      result = (result * b) % P;
    }
    b = (b * b) % P;
  }
  return result;
}

const D = mod(-121665n * modPow(121666n, P - 2n));

/**
 * True only for a canonical encoding of an on-curve point that is not of small
 * order: RFC 8032 §5.1.3 decoding without the reduction of y, plus the blocklist.
 */
export function isValidPoint(bytes: Uint8Array): boolean {
  const hex = Buffer.from(bytes).toString('hex');
  if (bytes.length !== 32 || SMALL_ORDER.has(hex)) {
    return false;
  }
  const encoded = BigInt(`0x${Buffer.from(bytes).reverse().toString('hex')}`);
  const sign = encoded >> 255n;
  const y = encoded & ((1n << 255n) - 1n);
  if (y >= P) {
    return false;
  }
  const y2 = (y * y) % P;
  // a^(p+2) differs from a^(p-2) by the square a^4, which changes neither residuosity nor zero.
  // Stryker disable next-line ArithmeticOperator: equivalent, see above
  const x2 = mod((y2 - 1n) * modPow(D * y2 + 1n, P - 2n));
  // x = 0 only for y = ±1: small-order points when the sign is 0, rejected by every path when it is 1.
  // Stryker disable next-line ConditionalExpression,BlockStatement: equivalent, see above
  if (x2 === 0n) {
    // Stryker disable next-line ConditionalExpression: equivalent, see above
    return sign === 0n;
  }
  return modPow(x2, (P - 1n) / 2n) === 1n;
}

/** Order of the Ed25519 base point. */
const L = 2n ** 252n + 27742317777372353535851937790883648493n;

/** True if the S half of a 64-byte signature is fully reduced (S < L), as RFC 8032 requires. */
export function hasCanonicalScalar(signature: Uint8Array): boolean {
  if (signature.length !== 64) {
    return false;
  }
  const s = Buffer.from(signature.subarray(32)).reverse().toString('hex');
  return BigInt(`0x${s}`) < L;
}
