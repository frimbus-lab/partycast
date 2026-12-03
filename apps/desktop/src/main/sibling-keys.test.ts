import { randomBytes } from 'node:crypto';

import { SiblingError, siblingPublicKeys } from '@partycast/identity';
import { describe, expect, it } from 'vitest';

import { openFromSelf, openSibling, sealSibling, sealToSelf } from './sibling-keys';

const SERVER = `pc1-${'b'.repeat(32)}`;

describe('sibling keys', () => {
  it('seals with one device and opens with the other, checking the sender', () => {
    const [a, b] = [new Uint8Array(randomBytes(32)), new Uint8Array(randomBytes(32))];
    const [keysA, keysB] = [siblingPublicKeys(a), siblingPublicKeys(b)];
    const body = {
      v: 1,
      id: randomBytes(16).toString('base64url'),
      server: SERVER,
      from: keysA.deviceId,
      to: keysB.deviceId,
      sentAt: 1,
      type: 'x',
      body: {},
    };
    const payload = new TextEncoder().encode(JSON.stringify(body));
    const wire = sealSibling(a, { recipient: keysB.boxKey, server: SERVER, payload });
    const checks = {
      server: SERVER,
      deviceId: keysB.deviceId,
      directory: (id: string) => (id === keysA.deviceId ? keysA.signKey : undefined),
      seen: () => false,
    };
    expect(openSibling(b, wire, checks)).toEqual(body);
    expect(() => openSibling(b, wire, { ...checks, directory: () => undefined })).toThrow(
      SiblingError,
    );
  });

  it('seals a secret to this device alone, for one purpose', () => {
    const seed = new Uint8Array(randomBytes(32));
    const { boxKey } = siblingPublicKeys(seed);
    const sealed = sealToSelf(boxKey, 'code', new TextEncoder().encode('secret'));
    expect(new TextDecoder().decode(openFromSelf(seed, 'code', sealed))).toBe('secret');
    expect(openFromSelf(seed, 'other', sealed)).toBeUndefined();
    expect(openFromSelf(new Uint8Array(randomBytes(32)), 'code', sealed)).toBeUndefined();
    expect(openFromSelf(seed, 'code', 'not base64!')).toBeUndefined();
  });
});
