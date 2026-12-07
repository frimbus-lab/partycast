import { fc, test } from '@fast-check/vitest';
import { arbitrary, build, wire } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { decodeChallenge, decodeDiscovery, decodeErrorCode, decodeSession } from './decode';

/** Values a field must not take: wrong types, and integers out of range. */
const notString = fc.oneof(fc.integer(), fc.boolean(), fc.constant(null), fc.constant(undefined));
const notUnixSeconds = fc.oneof(
  fc.integer({ max: -1 }),
  fc.double({ noInteger: true }),
  fc.string(),
  fc.constant(null),
);

describe('decodeDiscovery', () => {
  test.prop([wire.arbitrary('Discovery')])(
    'reads the essentials of any discovery document',
    (body) => {
      expect(decodeDiscovery(body)).toEqual({
        protocol: body.protocol,
        server: {
          name: body.server.name,
          key: body.server.key,
          fingerprint: body.server.fingerprint,
        },
        softwareVersion: body.server.softwareVersion.slice(0, 64),
        media: [...new Set(body.media?.features ?? [])].filter((feature) =>
          ['voice', 'camera', 'screenShare', 'watchLinks'].includes(feature),
        ),
        devices: (body.identity?.features ?? []).includes('devices'),
        pairing: (body.identity?.features ?? []).includes('pairing'),
        inbox: (body.identity?.features ?? []).includes('inbox'),
        recoveryLinks: (body.identity?.features ?? []).includes('recoveryLinks'),
        recovery: (body.identity?.features ?? []).includes('recovery'),
        access: [...new Set(body.access)].filter((mode) =>
          ['invite', 'request', 'password', 'open'].includes(mode),
        ),
      });
    },
  );

  it('reads whether the server lists devices, and an absent identity as none', () => {
    const body = build('Discovery');
    const devices = (value: unknown) => decodeDiscovery({ ...body, identity: value })?.devices;
    expect(devices({ features: ['recovery', 'devices'] })).toBe(true);
    expect(devices({ features: ['recovery'] })).toBe(false);
    expect(devices({ features: 'devices' })).toBe(false);
    expect(devices({})).toBe(false);
    expect(devices(undefined)).toBe(false);
    const pairing = (value: unknown) => decodeDiscovery({ ...body, identity: value })?.pairing;
    expect(pairing({ features: ['devices', 'pairing'] })).toBe(true);
    expect(pairing({ features: ['devices'] })).toBe(false);
    const inbox = (value: unknown) => decodeDiscovery({ ...body, identity: value })?.inbox;
    expect(inbox({ features: ['devices', 'inbox'] })).toBe(true);
    expect(inbox({ features: ['devices'] })).toBe(false);
    const recovery = (value: unknown) =>
      decodeDiscovery({ ...body, identity: value })?.recoveryLinks;
    expect(recovery({ features: ['recoveryLinks'] })).toBe(true);
    expect(recovery({ features: ['devices'] })).toBe(false);
    const phrase = (value: unknown) => decodeDiscovery({ ...body, identity: value })?.recovery;
    expect(phrase({ features: ['recoveryLinks', 'recovery'] })).toBe(true);
    expect(phrase({ features: ['recoveryLinks'] })).toBe(false);
  });

  it('keeps the access modes it knows, once each, and reads anything else as none', () => {
    const body = build('Discovery');
    const access = (value: unknown) => decodeDiscovery({ ...body, access: value })?.access;
    expect(access(['invite', 'ticket', 'password', 'invite', 3])).toEqual(['invite', 'password']);
    expect(access('request')).toEqual([]);
    expect(access(undefined)).toEqual([]);
  });

  it('keeps the media features it knows, once each, and reads none as chat only', () => {
    const body = build('Discovery');
    const media = (value: unknown) => decodeDiscovery({ ...body, media: value })?.media;
    expect(media({ features: ['voice', 'hologram', 'voice', 'camera', 7] })).toEqual([
      'voice',
      'camera',
    ]);
    expect(media({})).toEqual([]);
    expect(media({ features: 'voice' })).toEqual([]);
    expect(media(undefined)).toEqual([]);
  });

  it('keeps a LiveKit URL over TLS, or in plain text on loopback only', () => {
    const body = build('Discovery');
    const url = (livekitUrl: unknown) =>
      decodeDiscovery({ ...body, media: { features: ['voice'], livekitUrl } })?.livekitUrl;
    expect(url('wss://lk.example.com')).toBe('wss://lk.example.com/');
    expect(url('https://media.example.com/livekit')).toBe('https://media.example.com/livekit');
    expect(url('ws://127.0.0.1:7880')).toBe('ws://127.0.0.1:7880/');
    expect(url('http://localhost:7880')).toBe('http://localhost:7880/');
    for (const refused of [
      'ws://lk.example.com',
      'http://192.168.1.10:7880',
      'ftp://lk.example.com',
      'wss://user:secret@lk.example.com',
      `wss://lk.example.com/${'a'.repeat(2048)}`,
      'not a url',
      7,
      undefined,
    ]) {
      expect(url(refused)).toBeUndefined();
    }
  });

  it('reads a missing software version as empty, and cuts a long one short', () => {
    const body = build('Discovery');
    const { softwareVersion: _, ...server } = body.server;
    expect(decodeDiscovery({ ...body, server })?.softwareVersion).toBe('');
    const long = { ...body, server: { ...body.server, softwareVersion: 'v'.repeat(100) } };
    expect(decodeDiscovery(long)?.softwareVersion).toHaveLength(64);
  });

  test.prop([arbitrary('Discovery'), fc.constantFrom('name', 'key', 'fingerprint'), notString])(
    'refuses a server field that is not a string',
    (body, field, value) => {
      expect(
        decodeDiscovery({ ...body, server: { ...body.server, [field]: value } }),
      ).toBeUndefined();
    },
  );

  test.prop([
    arbitrary('Discovery'),
    fc.constantFrom('min', 'max'),
    fc.oneof(fc.string(), fc.constant(null), fc.double({ noInteger: true })),
  ])('refuses a protocol bound that is not an integer', (body, field, value) => {
    expect(
      decodeDiscovery({ ...body, protocol: { ...body.protocol, [field]: value } }),
    ).toBeUndefined();
  });

  it.each([undefined, null, [], 'x', {}, { protocol: {} }])('refuses %o', (body) => {
    expect(decodeDiscovery(body)).toBeUndefined();
  });
});

describe('decodeChallenge', () => {
  test.prop([arbitrary('Challenge')])('reads every challenge', (body) => {
    expect(decodeChallenge({ ...body, extra: 1 })).toEqual(body);
  });

  test.prop([arbitrary('Challenge'), notUnixSeconds])(
    'refuses a bad issuedAt',
    (body, issuedAt) => {
      expect(decodeChallenge({ ...body, issuedAt })).toBeUndefined();
    },
  );
});

describe('decodeSession', () => {
  test.prop([arbitrary('Session')])('reads every session', (body) => {
    expect(decodeSession(body)).toEqual(body);
  });

  test.prop([wire.arbitrary('Session')])('reads a role it does not know as member', (body) => {
    const roles: readonly string[] = ['owner', 'admin', 'moderator', 'member', 'newMember'];
    const role = roles.includes(body.member.role) ? body.member.role : 'member';
    expect(decodeSession(body)?.member.role).toBe(role);
  });

  test.prop([
    arbitrary('Session'),
    fc.oneof(fc.string(), fc.integer(), fc.constant('A'.repeat(64))),
  ])('drops a picture that is not a digest, keeping the member', (body, avatar) => {
    fc.pre(typeof avatar !== 'string' || !/^[0-9a-f]{64}$/.test(avatar));
    const decoded = decodeSession({ ...body, member: { ...body.member, avatar } });
    expect(decoded?.member).not.toHaveProperty('avatar');
    expect(decoded?.member.id).toBe(body.member.id);
  });

  test.prop([
    arbitrary('Session'),
    fc.oneof(
      notUnixSeconds.map((id) => ({ id })),
      notUnixSeconds.map((joinedAt) => ({ joinedAt })),
      notString.map((nickname) => ({ nickname })),
      notString.map((role) => ({ role })),
    ),
  ])('refuses a malformed member', (body, change) => {
    expect(decodeSession({ ...body, member: { ...body.member, ...change } })).toBeUndefined();
  });

  test.prop([arbitrary('Session'), notString, notUnixSeconds])(
    'refuses a malformed token or expiry',
    (body, token, expiresAt) => {
      expect(decodeSession({ ...body, token })).toBeUndefined();
      expect(decodeSession({ ...body, expiresAt })).toBeUndefined();
    },
  );
});

describe('decodeErrorCode', () => {
  test.prop([arbitrary('ApiError')])('reads every known code', (body) => {
    expect(decodeErrorCode(body)).toBe(body.error);
  });

  it('reads unknown codes as internal, and other bodies as no code', () => {
    expect(decodeErrorCode(build('ApiError', { error: 'internal' }))).toBe('internal');
    expect(decodeErrorCode({ error: 'quota_exceeded', message: '' })).toBe('internal');
    expect(decodeErrorCode({ error: 'toString' })).toBe('internal');
    expect(decodeErrorCode({ message: 'no code' })).toBeUndefined();
    expect(decodeErrorCode('internal')).toBeUndefined();
  });
});
