// The sibling message types (identity §16.1, ADR 0032): what each body holds, parsed as
// strictly as any network input. A sibling is the person's own device, but its message
// came through a server, from a version this one did not write. An unknown `type`, or a
// body that is not exactly valid, parses to `undefined` and is ignored; fields a body
// does not define are ignored too, so later versions can add some.

import { isDeviceId, isFingerprint, isOrigin, parseEnrollmentCode } from '@partycast/identity';

import { isDigest } from '../../shared/profile';
import { isRecovery, type RecoveryKeys } from '../devices/directory-file';
import { type BundleDevice, type BundleServer, MAX_LINKED_PICTURE } from '../linking/bundle';
import { isRecord } from '../linking/channel';
import { isDeviceLabel, isWireInteger, parseDevice } from '../linking/messages';
import { decodeBase64url } from '../linking/relay';
import { keyMatches } from '../servers/registry';

/** The longest community name a message may carry, as in the bundle. */
const MAX_NAME = 256;
/** At most this many key ids in a `deviceLinked`, as in the bundle. */
const MAX_KEYS = 500;
/** One `picturePart` carries at most this many bytes, so its message stays under 64 KiB. */
export const PICTURE_PART = 24 * 1024;
/** The largest default picture sibling messages carry, as linking does. */
export const MAX_SIBLING_PICTURE = MAX_LINKED_PICTURE;

/** A server this device joined, with a device invitation there for the recipient. */
export interface ServerJoined extends Required<BundleServer> {
  /** Unix seconds: when the invitation expires. */
  readonly expiresAt: number;
  /** The sender's key id there, so the recipient can write to it; absent if unknown. */
  readonly keyId?: number;
}

/** The default picture a `profile` names: its SHA-256 (hex) and size in bytes. */
export interface PictureRef {
  readonly digest: string;
  readonly size: number;
}

/** A share of the default picture: `data` is `b64u` of the bytes at `offset`. */
export interface PicturePart extends PictureRef {
  readonly offset: number;
  readonly data: string;
}

export type SiblingMessage =
  | { readonly type: 'serverJoined'; readonly body: ServerJoined }
  | { readonly type: 'serverLeft'; readonly body: { readonly fingerprint: string } }
  | {
      readonly type: 'deviceKey';
      readonly body: { readonly fingerprint: string; readonly keyId: number };
    }
  | { readonly type: 'deviceLinked'; readonly body: { readonly device: BundleDevice } }
  | {
      readonly type: 'deviceRenamed';
      readonly body: { readonly deviceId: string; readonly label: string | null };
    }
  | {
      readonly type: 'deviceRevoked';
      readonly body: { readonly deviceId: string; readonly revokedAt: number };
    }
  | {
      readonly type: 'profile';
      readonly body: { readonly nickname: string | null; readonly picture?: PictureRef | null };
    }
  | {
      readonly type: 'picturePart';
      readonly body: PicturePart;
    }
  | {
      readonly type: 'recovery';
      /** `proof`: the old phrase's signature of the change (identity §16.1), if the sender had it. */
      readonly body: { readonly recovery: RecoveryKeys | null; readonly proof?: string };
    };

export type SiblingMessageType = SiblingMessage['type'];

type Parser = (body: Record<string, unknown>) => SiblingMessage['body'] | undefined;

const PARSERS: Readonly<Record<SiblingMessageType, Parser>> = {
  serverJoined: parseServerJoined,
  serverLeft: ({ fingerprint }) => (isFingerprintText(fingerprint) ? { fingerprint } : undefined),
  deviceKey: ({ fingerprint, keyId }) =>
    isFingerprintText(fingerprint) && isWireInteger(keyId) ? { fingerprint, keyId } : undefined,
  deviceLinked: ({ device }) => {
    const parsed = parseLinked(device);
    return parsed ? { device: parsed } : undefined;
  },
  deviceRenamed: ({ deviceId, label }) =>
    isDeviceIdText(deviceId) && isDeviceLabel(label) ? { deviceId, label } : undefined,
  deviceRevoked: ({ deviceId, revokedAt }) =>
    isDeviceIdText(deviceId) && isWireInteger(revokedAt) ? { deviceId, revokedAt } : undefined,
  profile: parseProfile,
  picturePart: parsePicturePart,
  recovery: parseRecovery,
};

/** The message of `type` with `body`, or `undefined` for an unknown type or a bad body. */
export function parseSiblingMessage(type: string, body: unknown): SiblingMessage | undefined {
  if (!(Object.hasOwn(PARSERS, type) && isRecord(body))) {
    return undefined;
  }
  const parsed = PARSERS[type as SiblingMessageType](body);
  return parsed ? ({ type, body: parsed } as SiblingMessage) : undefined;
}

function parseServerJoined(body: Record<string, unknown>): ServerJoined | undefined {
  const { origin, fingerprint, key, name, invitation, expiresAt, keyId } = body;
  const valid =
    typeof origin === 'string' &&
    isOrigin(origin) &&
    isFingerprintText(fingerprint) &&
    typeof key === 'string' &&
    keyMatches(key, fingerprint) &&
    typeof name === 'string' &&
    name.length <= MAX_NAME &&
    isWireInteger(expiresAt) &&
    (keyId === undefined || isWireInteger(keyId));
  const code = typeof invitation === 'string' ? parseEnrollmentCode(invitation) : undefined;
  if (!(valid && code !== undefined)) {
    return undefined;
  }
  const own = keyId === undefined ? {} : { keyId };
  return { origin, fingerprint, key, name, invitation: code, expiresAt, ...own };
}

/** A device a sibling linked, as the bundle lists one: keys by server fingerprint. */
function parseLinked(value: unknown): BundleDevice | undefined {
  const device = parseDevice(value);
  const { linkedBy, linkedAt, keys } = isRecord(value) ? value : {};
  const by = linkedBy === null || isDeviceIdText(linkedBy);
  const valid = isRecord(keys) && Object.keys(keys).length <= MAX_KEYS;
  const entries = valid ? Object.entries(keys) : [];
  const keyIds = entries.every(([fp, id]) => isFingerprint(fp) && isWireInteger(id));
  if (!(device && by && isWireInteger(linkedAt) && valid && keyIds)) {
    return undefined;
  }
  const ids = Object.fromEntries(entries) as Record<string, number>;
  return { ...device, linkedBy: linkedBy as string | null, linkedAt, keys: ids };
}

function parseProfile(body: Record<string, unknown>): SiblingMessage['body'] | undefined {
  const { nickname, picture } = body;
  const named = nickname === null || isDeviceLabel(nickname);
  if (!named) {
    return undefined;
  }
  if (picture === undefined || picture === null) {
    return picture === null ? { nickname, picture } : { nickname };
  }
  const { digest, size } = isRecord(picture) ? picture : {};
  const fits = isWireInteger(size) && size > 0 && size <= MAX_SIBLING_PICTURE;
  return isDigest(digest) && fits ? { nickname, picture: { digest, size } } : undefined;
}

function parsePicturePart(body: Record<string, unknown>): PicturePart | undefined {
  const { digest, size, offset, data } = body;
  const bytes = typeof data === 'string' ? decodeBase64url(data) : undefined;
  const length = bytes?.length ?? 0;
  const fits = isWireInteger(size) && size <= MAX_SIBLING_PICTURE;
  const placed =
    fits && isWireInteger(offset) && offset % PICTURE_PART === 0 && offset + length <= size;
  const sized = length > 0 && length <= PICTURE_PART;
  return isDigest(digest) && placed && sized
    ? { digest, size: size as number, offset: offset as number, data: data as string }
    : undefined;
}

/** The keys, and a proof that is `b64u` of 64 bytes; a malformed proof drops the message. */
function parseRecovery({ recovery, proof }: Record<string, unknown>) {
  const keys = recovery === null || isRecovery(recovery);
  const signature = typeof proof === 'string' ? decodeBase64url(proof) : undefined;
  const proven = proof === undefined || signature?.length === 64;
  if (!(keys && proven)) {
    return undefined;
  }
  const picked = pickRecovery(recovery as RecoveryKeys | null);
  return proof === undefined ? { recovery: picked } : { recovery: picked, proof: proof as string };
}

function pickRecovery(recovery: RecoveryKeys | null): RecoveryKeys | null {
  return recovery === null ? null : { key: recovery.key, boxKey: recovery.boxKey };
}

function isFingerprintText(value: unknown): value is string {
  return typeof value === 'string' && isFingerprint(value);
}

function isDeviceIdText(value: unknown): value is string {
  return typeof value === 'string' && isDeviceId(value);
}
