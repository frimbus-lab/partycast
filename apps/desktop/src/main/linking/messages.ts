// The small encrypted messages of linking (identity §15.4): a device's description and the
// guest's per-server reports. Parsed strictly: they come from the person's own device,
// but through a relay and a peer this version did not write.

import {
  deviceId as deviceIdOf,
  isBoxPublicKey,
  isDeviceId,
  isFingerprint,
  parsePublicKey,
} from '@partycast/identity';

import { MAX_LABEL_LENGTH } from '../../shared/linked-devices';
import { checkNickname } from '../../shared/nickname';
import type { DirectoryDevice } from '../devices/directory-file';
import { type Fields, isRecord } from './channel';

/** A device as the linking messages describe it. */
export type WireDevice = Pick<DirectoryDevice, 'deviceId' | 'label' | 'signKey' | 'boxKey'>;

/** A guest's report on one server. */
export type Report =
  | { readonly t: 'enrolled'; readonly fingerprint: string; readonly keyId: number }
  | { readonly t: 'failed'; readonly fingerprint: string; readonly error: string }
  | { readonly t: 'done' };

/** Error codes in reports: short words; anything else reads as `unexpected`. */
const ERROR_TEXT = /^[A-Za-z_]{1,64}$/;

export function isWireInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

/** Whether `label` is a device name as the guest may send it: canonical, or `null`. */
export function isDeviceLabel(label: unknown): label is string | null {
  if (label === null) {
    return true;
  }
  if (typeof label !== 'string' || label.length > MAX_LABEL_LENGTH) {
    return false;
  }
  const checked = checkNickname(label);
  return checked.ok && checked.nickname === label;
}

export function isSigningKey(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  try {
    parsePublicKey(value);
    return true;
  } catch {
    return false;
  }
}

/** The device in `value`, whose id must be that of its signing key; `undefined` otherwise. */
export function parseDevice(value: unknown): WireDevice | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { deviceId, label, signKey, boxKey } = value;
  const valid =
    typeof deviceId === 'string' &&
    isDeviceId(deviceId) &&
    isSigningKey(signKey) &&
    deviceIdOf(signKey) === deviceId &&
    typeof boxKey === 'string' &&
    isBoxPublicKey(boxKey) &&
    isDeviceLabel(label);
  return valid ? { deviceId, label, signKey, boxKey } : undefined;
}

/** Exactly a device's wire fields, whatever else `device` holds. */
export function deviceFields({ deviceId, label, signKey, boxKey }: WireDevice): WireDevice {
  return { deviceId, label, signKey, boxKey };
}

/** The guest's first message: its device, `undefined` if malformed. */
export function parseConfirmed(message: Fields): WireDevice | undefined {
  return message.t === 'confirmed' ? parseDevice(message.device) : undefined;
}

/** A guest's report, `undefined` if malformed. */
export function parseReport(message: Fields): Report | undefined {
  const { t, fingerprint, keyId, error } = message;
  if (t === 'done') {
    return { t };
  }
  if (typeof fingerprint !== 'string' || !isFingerprint(fingerprint)) {
    return undefined;
  }
  if (t === 'enrolled' && isWireInteger(keyId)) {
    return { t, fingerprint, keyId };
  }
  if (t === 'failed' && typeof error === 'string') {
    return { t, fingerprint, error: ERROR_TEXT.test(error) ? error : 'unexpected' };
  }
  return undefined;
}
