// ChaCha20-Poly1305 (RFC 8439): 32-byte key, 12-byte nonce, 16-byte tag appended.
//
// From @noble/ciphers rather than node:crypto: Electron's BoringSSL offers no
// chacha20-poly1305 cipher (`mise run test:electron-crypto` runs these tests there).

import { chacha20poly1305 } from '@noble/ciphers/chacha.js';

export function aeadSeal(
  key: Uint8Array,
  nonce: Uint8Array,
  aad: Uint8Array,
  plaintext: Uint8Array,
): Uint8Array {
  return chacha20poly1305(key, nonce, aad).encrypt(plaintext);
}

/** The plaintext, or `undefined` unless `sealed` authenticates under `key`, `nonce` and `aad`. */
export function aeadOpen(
  key: Uint8Array,
  nonce: Uint8Array,
  aad: Uint8Array,
  sealed: Uint8Array,
): Uint8Array | undefined {
  // An empty catch block returns undefined too.
  // Stryker disable BlockStatement
  try {
    return chacha20poly1305(key, nonce, aad).decrypt(sealed);
  } catch {
    return undefined;
  }
  // Stryker restore BlockStatement
}
