// The 128 bits of a recovery phrase while a flow needs them (ADR 0033, "Where it is never
// kept"): in this object only, in the main process, never written, logged or sent to the
// main window. `erase()` overwrites the bytes; every flow erases in a `finally`. The words
// derived from them are JavaScript strings, which cannot be overwritten: flows drop them as
// soon as the window has them, and the pull request says what that leaves to the garbage
// collector.

import { randomBytes } from 'node:crypto';
import { inspect } from 'node:util';

import {
  decodePhrase,
  encodePhrase,
  type RecoveryPublicKeys,
  recoveryPublicKeys,
} from '@partycast/identity';

const ENTROPY_BYTES = 16;
const REDACTED = 'PhraseSecret(<redacted>)';

export class PhraseSecret {
  private erased = false;

  private constructor(private readonly entropy: Uint8Array) {}

  /** 128 bits from the system's secure random source. */
  static generate(random: (size: number) => Uint8Array = randomBytes): PhraseSecret {
    return new PhraseSecret(new Uint8Array(random(ENTROPY_BYTES)));
  }

  /** The words typed, decoded; throws `PhraseError` as `decodePhrase` does. */
  static fromWords(words: readonly string[]): PhraseSecret {
    return new PhraseSecret(decodePhrase(words.join(' ')));
  }

  /** The twelve words, for the secure window alone. */
  words(): string[] {
    return this.use(encodePhrase).split(' ');
  }

  /** The phrase's public keys, which devices keep. */
  publicKeys(): RecoveryPublicKeys {
    return this.use(recoveryPublicKeys);
  }

  /** Runs `use` on the bytes, which it must not keep. */
  use<T>(use: (entropy: Uint8Array) => T): T {
    if (this.erased) {
      throw new Error('The phrase was erased');
    }
    return use(this.entropy);
  }

  /** Overwrites the bytes; the secret is unusable from then on. Safe to call twice. */
  erase(): void {
    this.entropy.fill(0);
    this.erased = true;
  }

  get isErased(): boolean {
    return this.erased;
  }

  toJSON(): string {
    return REDACTED;
  }

  toString(): string {
    return REDACTED;
  }

  [inspect.custom](): string {
    return REDACTED;
  }
}
