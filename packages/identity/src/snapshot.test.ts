import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { boxPublicKey } from './box-key';
import { base64url } from './encoding';
import { hpkeSeal } from './hpke';
import {
  checkSnapshotSize,
  MAX_SNAPSHOT_SEALED,
  openSnapshot,
  type RecoverySnapshot,
  SNAPSHOT_STEP,
  sealSnapshot,
  snapshotInfo,
  snapshotPlaintext,
} from './snapshot';
import { seed } from './test-support/arbitraries';

const SERVER = `pc1-${'d'.repeat(32)}`;
const server = fc.record({
  origin: fc.string(),
  fingerprint: fc.string(),
  key: fc.string(),
  name: fc.string(),
});
const snapshot: fc.Arbitrary<RecoverySnapshot> = fc.record({
  v: fc.constant(1 as const),
  writtenAt: fc.maxSafeNat(),
  servers: fc.array(server, { maxLength: 8 }),
});

describe('recovery snapshots (identity §14.6)', () => {
  test.prop([snapshot])('are padded with spaces to a multiple of 4096 bytes', (s) => {
    const plaintext = snapshotPlaintext(s);
    const json = new TextEncoder().encode(JSON.stringify(s));
    expect(plaintext.length % SNAPSHOT_STEP).toBe(0);
    expect(plaintext.length - json.length).toBeLessThan(SNAPSHOT_STEP);
    expect(plaintext.subarray(0, json.length)).toEqual(json);
    expect(plaintext.subarray(json.length).every((byte) => byte === 0x20)).toBe(true);
  });

  it('counts bytes, not characters, and adds nothing to a full step', () => {
    const named = (name: string): RecoverySnapshot => ({
      v: 1,
      writtenAt: 0,
      servers: [{ origin: '', fingerprint: '', key: '', name }],
    });
    const empty = JSON.stringify(named('')).length;
    const padded = (name: string) => snapshotPlaintext(named(name)).length;
    expect(padded('x'.repeat(SNAPSHOT_STEP - empty - 1))).toBe(SNAPSHOT_STEP);
    expect(padded('x'.repeat(SNAPSHOT_STEP - empty))).toBe(SNAPSHOT_STEP);
    expect(padded('x'.repeat(SNAPSHOT_STEP - empty + 1))).toBe(2 * SNAPSHOT_STEP);
    expect(padded('é'.repeat(SNAPSHOT_STEP / 2))).toBe(2 * SNAPSHOT_STEP);
  });

  test.prop([seed, snapshot])('seal and open for the server they were written to', (box, s) => {
    const wire = sealSnapshot(boxPublicKey(box), SERVER, s);
    expect(openSnapshot(box, SERVER, wire)).toEqual(s);
    expect(openSnapshot(box, `pc1-${'e'.repeat(32)}`, wire)).toBeUndefined();
  });

  it('may not seal to more than 64 KiB', () => {
    expect(() => checkSnapshotSize(new Uint8Array(15 * SNAPSHOT_STEP))).not.toThrow();
    expect(() => checkSnapshotSize(new Uint8Array(16 * SNAPSHOT_STEP))).toThrow(
      new RangeError('A sealed snapshot may not exceed 64 KiB'),
    );
    const name = 'x'.repeat(16 * SNAPSHOT_STEP);
    const big: RecoverySnapshot = {
      v: 1,
      writtenAt: 0,
      servers: [{ origin: '', fingerprint: '', key: '', name }],
    };
    expect(() => sealSnapshot(boxPublicKey(new Uint8Array(32).fill(1)), SERVER, big)).toThrow(
      RangeError,
    );
  });

  it('open a sealed size of exactly 64 KiB and nothing larger', () => {
    const box = new Uint8Array(32).fill(3);
    const json = '{"v":1,"writtenAt":0,"servers":[]}';
    const seal = (length: number) =>
      base64url(
        hpkeSeal(
          boxPublicKey(box),
          snapshotInfo(SERVER),
          new Uint8Array(),
          new TextEncoder().encode(json.padEnd(length, ' ')),
        ),
      );
    const limit = MAX_SNAPSHOT_SEALED - 32 - 16;
    expect(openSnapshot(box, SERVER, seal(limit))).toEqual(JSON.parse(json));
    expect(openSnapshot(box, SERVER, seal(limit + 1))).toBeUndefined();
    expect(() => checkSnapshotSize(new Uint8Array(limit))).not.toThrow();
    expect(() => checkSnapshotSize(new Uint8Array(limit + 1))).toThrow(RangeError);
    const invalid = new TextEncoder().encode('{"v":1,"writtenAt":0,"servers":["X"]}');
    invalid[invalid.indexOf(0x58)] = 0xff;
    const wire = base64url(
      hpkeSeal(boxPublicKey(box), snapshotInfo(SERVER), new Uint8Array(), invalid),
    );
    expect(openSnapshot(box, SERVER, wire)).toBeUndefined();
  });

  it('open nothing else', () => {
    const box = new Uint8Array(32).fill(2);
    const seal = (text: string) =>
      base64url(
        hpkeSeal(
          boxPublicKey(box),
          snapshotInfo(SERVER),
          new Uint8Array(),
          new TextEncoder().encode(text),
        ),
      );
    for (const wire of [
      'not b64u!',
      `${seal('{}')}A`,
      base64url(new Uint8Array(MAX_SNAPSHOT_SEALED + 1)),
      seal('{"v":2,"servers":[]}'),
      seal('{"v":1,"servers":{}}'),
      seal('not json'),
      seal('null'),
    ]) {
      expect(openSnapshot(box, SERVER, wire), wire.slice(0, 20)).toBeUndefined();
    }
  });
});
