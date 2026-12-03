// The bundle the host sends the new device once both people confirmed the digits
// (identity §15.4, ADR 0030): the servers with their device invitations, the other linked
// devices, the default profile and the settings. It holds bearer secrets, the invitation
// codes, so it lives only in the main process, inside the encrypted channel, and is never
// logged. The guest parses it as strictly as any network input.

import { isBoxPublicKey, isDeviceId, isOrigin, parseEnrollmentCode } from '@partycast/identity';

import { PROFILE_FIELDS, type ProfileField } from '../../shared/settings';
import { keyMatches } from '../servers/registry';
import { type Fields, isRecord } from './channel';
import { isSigningKey, isWireInteger, parseDevice, type WireDevice } from './messages';

/** At most this many servers and other devices in one bundle. */
export const MAX_BUNDLE_SERVERS = 500;
export const MAX_BUNDLE_DEVICES = 64;
/** The largest default picture linking carries, and each `picture` message's share. */
export const MAX_LINKED_PICTURE = 1024 * 1024;
export const PICTURE_CHUNK = 128 * 1024;
const MAX_NAME = 256;

/** Key ids by server fingerprint. */
export type KeyIds = Readonly<Record<string, number>>;

export interface BundleServer {
  readonly origin: string;
  readonly fingerprint: string;
  /** The server's `ed25519:` key, whose fingerprint is `fingerprint`. */
  readonly key: string;
  readonly name: string;
  /** A device invitation code (identity §13), absent where none could be made. */
  readonly invitation?: string;
}

export interface BundleDevice extends WireDevice {
  readonly linkedBy: string | null;
  readonly linkedAt: number;
  readonly keys: KeyIds;
}

export interface BundleProfile {
  readonly nickname: string | null;
  /** The fields each server, by fingerprint, keeps its own. */
  readonly custom: Readonly<Record<string, readonly ProfileField[]>>;
  /** The default picture's size in bytes, when one follows. */
  readonly picture?: number;
}

export interface Bundle {
  readonly from: WireDevice & { readonly keys: KeyIds };
  readonly devices: readonly BundleDevice[];
  readonly servers: readonly BundleServer[];
  readonly recovery?: { readonly key: string; readonly boxKey: string };
  readonly profile: BundleProfile;
  /** Untrusted until the settings store validates each part (`guest-apply.ts`). */
  readonly settings: Fields;
}

/** The bundle as an encrypted message's fields. */
export function bundleMessage(bundle: Bundle): Fields {
  return { t: 'bundle', ...bundle };
}

/** The bundle in `message`, or `undefined` if any part of it is malformed. */
export function parseBundle(message: Fields): Bundle | undefined {
  if (message.t !== 'bundle') {
    return undefined;
  }
  const servers = parseServers(message.servers);
  const from = parseFrom(message.from);
  const devices = parseDevices(message.devices);
  const profile = parseProfile(message.profile);
  const recovery = parseRecovery(message.recovery);
  const settings = message.settings;
  if (!(servers && from && devices && profile && recovery && isRecord(settings))) {
    return undefined;
  }
  const known = recovery === 'absent' ? {} : { recovery };
  return { from, devices, servers, profile, settings, ...known };
}

function parseServers(value: unknown): BundleServer[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_BUNDLE_SERVERS) {
    return undefined;
  }
  const servers = value.map(parseServer);
  if (!servers.every((server) => server !== undefined)) {
    return undefined;
  }
  const unique = (key: 'origin' | 'fingerprint') =>
    new Set(servers.map((server) => server[key])).size === servers.length;
  return unique('origin') && unique('fingerprint') ? servers : undefined;
}

function parseServer(value: unknown): BundleServer | undefined {
  const { origin, fingerprint, key, name, invitation } = isRecord(value) ? value : {};
  const valid =
    typeof origin === 'string' &&
    isOrigin(origin) &&
    typeof fingerprint === 'string' &&
    typeof key === 'string' &&
    keyMatches(key, fingerprint) &&
    typeof name === 'string' &&
    name.length <= MAX_NAME;
  if (!valid) {
    return undefined;
  }
  if (invitation === undefined) {
    return { origin, fingerprint, key, name };
  }
  const code = typeof invitation === 'string' ? parseEnrollmentCode(invitation) : undefined;
  return code === undefined ? undefined : { origin, fingerprint, key, name, invitation: code };
}

function parseKeys(value: unknown): KeyIds | undefined {
  if (!isRecord(value) || Object.keys(value).length > MAX_BUNDLE_SERVERS) {
    return undefined;
  }
  return Object.values(value).every(isWireInteger) ? (value as KeyIds) : undefined;
}

function parseFrom(value: unknown): Bundle['from'] | undefined {
  const device = parseDevice(value);
  const keys = isRecord(value) ? parseKeys(value.keys) : undefined;
  return device && keys ? { ...device, keys } : undefined;
}

function parseDevices(value: unknown): BundleDevice[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_BUNDLE_DEVICES) {
    return undefined;
  }
  const devices = value.map((entry: unknown) => {
    const device = parseDevice(entry);
    const { linkedBy, linkedAt, keys } = isRecord(entry) ? entry : {};
    const by = linkedBy === null || (typeof linkedBy === 'string' && isDeviceId(linkedBy));
    const parsedKeys = parseKeys(keys);
    return device && by && isWireInteger(linkedAt) && parsedKeys
      ? { ...device, linkedBy: linkedBy as string | null, linkedAt, keys: parsedKeys }
      : undefined;
  });
  return devices.every((device) => device !== undefined) ? devices : undefined;
}

function parseProfile(value: unknown): BundleProfile | undefined {
  const { nickname, custom, picture } = isRecord(value) ? value : {};
  const name = nickname === null || (typeof nickname === 'string' && nickname.length <= MAX_NAME);
  const size =
    picture === undefined ||
    (isWireInteger(picture) && picture > 0 && picture <= MAX_LINKED_PICTURE);
  const fields = parseCustom(custom);
  if (!(name && size && fields)) {
    return undefined;
  }
  return {
    nickname: nickname as string | null,
    custom: fields,
    ...(picture === undefined ? {} : { picture: picture as number }),
  };
}

function parseCustom(value: unknown): BundleProfile['custom'] | undefined {
  if (!isRecord(value) || Object.keys(value).length > MAX_BUNDLE_SERVERS) {
    return undefined;
  }
  const lists = Object.values(value);
  const valid = lists.every(
    (list) =>
      Array.isArray(list) &&
      list.every((field) => (PROFILE_FIELDS as readonly unknown[]).includes(field)) &&
      new Set(list).size === list.length,
  );
  return valid ? (value as BundleProfile['custom']) : undefined;
}

/** The recovery keys, `absent`, or `undefined` when malformed. */
function parseRecovery(value: unknown): Bundle['recovery'] | 'absent' | undefined {
  if (value === undefined) {
    return 'absent';
  }
  const { key, boxKey } = isRecord(value) ? value : {};
  const valid = isSigningKey(key) && typeof boxKey === 'string' && isBoxPublicKey(boxKey);
  return valid ? { key, boxKey } : undefined;
}
