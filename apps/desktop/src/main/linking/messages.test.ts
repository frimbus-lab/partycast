import { fc, test } from '@fast-check/vitest';
import { siblingPublicKeys } from '@partycast/identity';
import { describe, expect, it } from 'vitest';

import { fingerprintText, seed } from '../test-support/arbitraries';
import { isDeviceLabel, parseConfirmed, parseDevice, parseReport } from './messages';

const device = seed.map((bytes) => ({ ...siblingPublicKeys(bytes), label: 'Laptop' }));

describe('parseDevice', () => {
  test.prop([device])('reads a device whose id is that of its signing key', (value) => {
    expect(parseDevice({ ...value, extra: 1 })).toEqual(value);
    expect(parseConfirmed({ t: 'confirmed', device: value })).toEqual(value);
  });

  test.prop([device, seed])('refuses another device’s id', (value, other) => {
    expect(parseDevice({ ...value, deviceId: siblingPublicKeys(other).deviceId })).toBeUndefined();
  });

  test.prop([device, fc.constantFrom('signKey', 'boxKey', 'deviceId', 'label')])(
    'refuses a device without one of its fields',
    (value, field) => {
      const { [field]: _, ...rest } = value;
      expect(parseDevice(rest)).toBeUndefined();
    },
  );

  test.prop([device])('refuses a box key that is a signing key, and the reverse', (value) => {
    expect(parseDevice({ ...value, boxKey: value.signKey })).toBeUndefined();
    expect(parseDevice({ ...value, signKey: value.boxKey })).toBeUndefined();
  });

  it('is not confirmed by another message', () => {
    const value = fc.sample(device, 1)[0];
    expect(parseConfirmed({ t: 'bundle', device: value })).toBeUndefined();
    expect(parseDevice('device')).toBeUndefined();
  });
});

describe('isDeviceLabel', () => {
  it.each([
    [null, true],
    ['Laptop', true],
    ['', false],
    [' Laptop', false],
    ['x'.repeat(33), false],
    ['x'.repeat(300), false],
    [7, false],
  ])('%j is a label: %s', (label, valid) => {
    expect(isDeviceLabel(label)).toBe(valid);
  });
});

describe('parseReport', () => {
  test.prop([fingerprintText, fc.maxSafeNat()])('reads a server joined', (fingerprint, keyId) => {
    expect(parseReport({ t: 'enrolled', fingerprint, keyId })).toEqual({
      t: 'enrolled',
      fingerprint,
      keyId,
    });
  });

  test.prop([fingerprintText])('reads a failure, and words it cannot read as unexpected', (fp) => {
    expect(parseReport({ t: 'failed', fingerprint: fp, error: 'key_in_use' })).toMatchObject({
      error: 'key_in_use',
    });
    expect(parseReport({ t: 'failed', fingerprint: fp, error: 'a\nb' })).toMatchObject({
      error: 'unexpected',
    });
  });

  it('reads the end', () => {
    expect(parseReport({ t: 'done' })).toEqual({ t: 'done' });
  });

  test.prop([fingerprintText])('refuses anything else', (fingerprint) => {
    expect(parseReport({ t: 'enrolled', fingerprint, keyId: -1 })).toBeUndefined();
    expect(parseReport({ t: 'enrolled', fingerprint: 'pc1-x', keyId: 1 })).toBeUndefined();
    expect(parseReport({ t: 'failed', fingerprint, error: 1 })).toBeUndefined();
    expect(parseReport({ t: 'bundle', fingerprint })).toBeUndefined();
  });
});
