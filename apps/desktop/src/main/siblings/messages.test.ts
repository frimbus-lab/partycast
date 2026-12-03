import { randomBytes } from 'node:crypto';

import { fc, test } from '@fast-check/vitest';
import { enrollmentCode, siblingPublicKeys } from '@partycast/identity';
import { describe, expect, it } from 'vitest';

import { serverKeys } from '../test-support/servers';
import { MAX_SIBLING_PICTURE, PICTURE_PART, parseSiblingMessage } from './messages';

const [server] = fc.sample(serverKeys, { numRuns: 1, seed: 11 });
const device = siblingPublicKeys(randomBytes(32));
const digest = 'a'.repeat(64);

const VALID: Record<string, Record<string, unknown>> = {
  serverJoined: {
    origin: 'https://amigos.example.com',
    fingerprint: server?.fingerprint,
    key: server?.key,
    name: 'Os Amigos',
    invitation: enrollmentCode(new Uint8Array(randomBytes(16))),
    expiresAt: 10,
    keyId: 3,
  },
  serverLeft: { fingerprint: server?.fingerprint },
  deviceKey: { fingerprint: server?.fingerprint, keyId: 4 },
  deviceLinked: {
    device: {
      ...device,
      label: 'Phone',
      linkedBy: null,
      linkedAt: 5,
      keys: { [server?.fingerprint ?? '']: 7 },
    },
  },
  deviceRenamed: { deviceId: device.deviceId, label: 'Laptop' },
  deviceRevoked: { deviceId: device.deviceId, revokedAt: 9 },
  profile: { nickname: 'Ana', picture: { digest, size: 100 } },
  picturePart: { digest, size: 100, offset: 0, data: 'AAAA' },
  recovery: { recovery: { key: device.signKey, boxKey: device.boxKey } },
};

/** One change per type that breaks a rule of its body. */
const BROKEN: [string, Record<string, unknown>][] = [
  ['serverJoined', { origin: 'http://amigos.example.com/' }],
  ['serverJoined', { key: device.signKey }],
  ['serverJoined', { invitation: 'short' }],
  ['serverJoined', { name: 'x'.repeat(257) }],
  ['serverJoined', { expiresAt: -1 }],
  ['serverJoined', { keyId: 1.5 }],
  ['serverLeft', { fingerprint: 'pc1-x' }],
  ['deviceKey', { keyId: '4' }],
  ['deviceLinked', { device: { ...device, label: null, linkedBy: 'x', linkedAt: 1, keys: {} } }],
  [
    'deviceLinked',
    { device: { ...device, label: null, linkedBy: null, linkedAt: 1, keys: { x: 1 } } },
  ],
  [
    'deviceLinked',
    { device: { ...device, deviceId: siblingPublicKeys(randomBytes(32)).deviceId } },
  ],
  ['deviceRenamed', { label: ' padded ' }],
  ['deviceRenamed', { deviceId: 'short' }],
  ['deviceRevoked', { revokedAt: null }],
  ['profile', { nickname: 7 }],
  ['profile', { picture: { digest: 'A'.repeat(64), size: 1 } }],
  ['profile', { picture: { digest, size: MAX_SIBLING_PICTURE + 1 } }],
  ['picturePart', { offset: 1 }],
  ['picturePart', { offset: PICTURE_PART, size: PICTURE_PART + 1, data: 'AAAAAA' }],
  ['picturePart', { data: '' }],
  ['picturePart', { data: 'A'.repeat(Math.ceil((PICTURE_PART * 4) / 3) + 4) }],
  ['recovery', { recovery: { key: device.signKey } }],
];

describe('parseSiblingMessage', () => {
  it.each(Object.entries(VALID))('reads a valid %s', (type, body) => {
    expect(parseSiblingMessage(type, body)).toEqual({ type, body });
  });

  it.each(BROKEN)('refuses a %s that breaks a rule: %j', (type, change) => {
    expect(parseSiblingMessage(type, { ...VALID[type], ...change })).toBeUndefined();
  });

  it.each(Object.entries(VALID))('ignores fields %s does not define', (type, body) => {
    expect(parseSiblingMessage(type, { ...body, later: true })).toEqual({ type, body });
  });

  test.prop([fc.string(), fc.anything()])('never throws, whatever it is given', (type, body) => {
    expect(() => parseSiblingMessage(type, body)).not.toThrow();
  });

  it('ignores an unknown type, an inherited name, and a body that is not an object', () => {
    expect(parseSiblingMessage('later', {})).toBeUndefined();
    expect(parseSiblingMessage('toString', {})).toBeUndefined();
    expect(parseSiblingMessage('serverLeft', [VALID.serverLeft])).toBeUndefined();
  });

  it('reads a profile without a picture as unchanged, and null as none', () => {
    expect(parseSiblingMessage('profile', { nickname: null })).toEqual({
      type: 'profile',
      body: { nickname: null },
    });
    expect(parseSiblingMessage('profile', { nickname: null, picture: null })).toMatchObject({
      body: { picture: null },
    });
    expect(parseSiblingMessage('recovery', { recovery: null })).toMatchObject({
      body: { recovery: null },
    });
  });
});

describe('a recovery message’s proof (identity §16.1)', () => {
  const keys = { key: device.signKey, boxKey: device.boxKey };
  const proof = randomBytes(64).toString('base64url');

  it('is kept when it is a signature’s length of base64url', () => {
    expect(parseSiblingMessage('recovery', { recovery: keys, proof })?.body).toEqual({
      recovery: keys,
      proof,
    });
  });

  it('drops the message when it is anything else', () => {
    for (const bad of [42, '', randomBytes(32).toString('base64url'), `${proof}=`]) {
      expect(parseSiblingMessage('recovery', { recovery: keys, proof: bad })).toBeUndefined();
    }
  });
});
