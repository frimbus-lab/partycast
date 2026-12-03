// Device invitation and recovery link codes, and recovery links (identity §13).

import { createHash } from 'node:crypto';

import { base32Lower, isBase32LowerOf } from './encoding';
import { isFingerprint } from './keys';
import { appLinkOrigin, isOrigin } from './origin';

const CODE_BYTES = 16;
const RECOVERY_PATH = '/r/';
const APP_LINK_PREFIX = 'partycast://';

/** The code for 16 bytes from a secure random source: `b32l`, 26 characters. */
export function enrollmentCode(bytes: Uint8Array): string {
  if (bytes.length !== CODE_BYTES) {
    throw new RangeError('A code is made from exactly 16 bytes');
  }
  return base32Lower(bytes);
}

/** The code in lowercase, or `undefined` unless `text` is `b32l` of 16 bytes in any case. */
export function parseEnrollmentCode(text: string): string | undefined {
  const lower = text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  return isBase32LowerOf(lower, CODE_BYTES) ? lower : undefined;
}

/** What a server stores instead of a code: SHA-256 of its 26 lowercase ASCII characters. */
export function enrollmentCodeHash(code: string): Uint8Array {
  const parsed = parseEnrollmentCode(code);
  if (parsed === undefined) {
    throw new TypeError('A code must be b32l of 16 bytes');
  }
  return new Uint8Array(createHash('sha256').update(parsed).digest());
}

/** The parts of a recovery link. */
export interface RecoveryLink {
  /** Canonical server origin; every request goes here. */
  readonly origin: string;
  /** The code, in lowercase. */
  readonly code: string;
  /** Server fingerprint to pin before signing in. */
  readonly fingerprint: string;
}

function tail({ code, fingerprint }: RecoveryLink): string {
  return `${RECOVERY_PATH}${code}#${fingerprint}`;
}

/** The web link, `<origin>/r/<code>#<fingerprint>`. */
export function formatRecoveryLink(link: RecoveryLink): string {
  const valid = isOrigin(link.origin) && parseEnrollmentCode(link.code) === link.code;
  if (!valid || !isFingerprint(link.fingerprint)) {
    throw new TypeError('Invalid recovery link');
  }
  return `${link.origin}${tail(link)}`;
}

/**
 * The app link, `partycast://<host>[:<port>]/r/<code>#<fingerprint>`, or `undefined` for an
 * `https` origin on a loopback host, which app links read as `http`.
 */
export function formatRecoveryAppLink(link: RecoveryLink): string | undefined {
  formatRecoveryLink(link);
  const authority = link.origin.slice(link.origin.indexOf('://') + 3);
  return appLinkOrigin(authority) === link.origin
    ? `${APP_LINK_PREFIX}${authority}${tail(link)}`
    : undefined;
}

/**
 * The recovery link in `text`, either form, or `undefined`. Only links already in canonical
 * form are accepted: nothing is normalized except the case of the code.
 */
export function parseRecoveryLink(text: string): RecoveryLink | undefined {
  const match = /^([a-z]+:\/\/[^/]*)\/r\/([^#]*)#(.*)/s.exec(text);
  if (match === null) {
    return undefined;
  }
  const [, head, codeText, fingerprint] = match as unknown as [string, string, string, string];
  const webOrigin = isOrigin(head) ? head : undefined;
  const origin = head.startsWith(APP_LINK_PREFIX)
    ? appLinkOrigin(head.slice(APP_LINK_PREFIX.length))
    : webOrigin;
  const code = parseEnrollmentCode(codeText);
  const valid = origin !== undefined && isFingerprint(fingerprint);
  return valid && code !== undefined ? { origin, code, fingerprint } : undefined;
}
