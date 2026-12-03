// The recovery snapshot (identity §14.6): the list of servers, padded and sealed with HPKE
// to the recovery box key.

import { lines } from './auth';
import { base64url, decodeBase64urlAny, isRecord, parseJson } from './encoding';
import { HPKE_ENC_BYTES, hpkeOpen, hpkeSeal } from './hpke';

/** Plaintexts are padded with spaces to a multiple of this many bytes. */
export const SNAPSHOT_STEP = 4096;
/** The largest sealed snapshot, decoded: 64 KiB. */
export const MAX_SNAPSHOT_SEALED = 64 * 1024;
const TAG_BYTES = 16;

export interface SnapshotServer {
  readonly origin: string;
  readonly fingerprint: string;
  readonly key: string;
  readonly name: string;
}

export interface RecoverySnapshot {
  readonly v: 1;
  /** Unix seconds. */
  readonly writtenAt: number;
  readonly servers: readonly SnapshotServer[];
}

/** `msg("partycast-recovery-snapshot-v1", fp)`, the HPKE `info`. */
export function snapshotInfo(server: string): Uint8Array {
  return lines(['partycast-recovery-snapshot-v1', server]);
}

/** The snapshot's compact JSON, in the field order of the spec, padded with spaces. */
export function snapshotPlaintext({ v, writtenAt, servers }: RecoverySnapshot): Uint8Array {
  const list = servers.map(({ origin, fingerprint, key, name }) => ({
    origin,
    fingerprint,
    key,
    name,
  }));
  const json = new TextEncoder().encode(JSON.stringify({ v, writtenAt, servers: list }));
  const padded = new Uint8Array(Math.ceil(json.length / SNAPSHOT_STEP) * SNAPSHOT_STEP).fill(0x20);
  padded.set(json);
  return padded;
}

/** Throws `RangeError` when a padded plaintext would seal to more than 64 KiB. */
export function checkSnapshotSize(plaintext: Uint8Array): void {
  if (HPKE_ENC_BYTES + plaintext.length + TAG_BYTES > MAX_SNAPSHOT_SEALED) {
    throw new RangeError('A sealed snapshot may not exceed 64 KiB');
  }
}

/** Pads and seals `snapshot` to the recovery box key for the server `server`: `b64u(enc ‖ ct)`. */
export function sealSnapshot(
  recoveryBoxKey: string,
  server: string,
  snapshot: RecoverySnapshot,
): string {
  const plaintext = snapshotPlaintext(snapshot);
  checkSnapshotSize(plaintext);
  return base64url(hpkeSeal(recoveryBoxKey, snapshotInfo(server), new Uint8Array(), plaintext));
}

/** Opens a snapshot read from the server `server`, or `undefined` if it does not open. */
export function openSnapshot(
  recoveryBoxPrivateKey: Uint8Array,
  server: string,
  wire: string,
): RecoverySnapshot | undefined {
  const sealed = decodeBase64urlAny(wire);
  if (!sealed || sealed.length > MAX_SNAPSHOT_SEALED) {
    return undefined;
  }
  const plaintext = hpkeOpen(recoveryBoxPrivateKey, snapshotInfo(server), new Uint8Array(), sealed);
  const snapshot = plaintext && parseJson(plaintext);
  const valid = isRecord(snapshot) && snapshot.v === 1 && Array.isArray(snapshot.servers);
  return valid ? (snapshot as unknown as RecoverySnapshot) : undefined;
}
