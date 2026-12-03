import { fc, test } from '@fast-check/vitest';
import { build, wire } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { decodeDevices, listDevices, revokeDevice } from './wire';

describe('decodeDevices', () => {
  test.prop([fc.array(wire.arbitrary('Device'), { maxLength: 4 })])(
    'reads any device list, unknown enrollments as unknown',
    (devices) => {
      const decoded = decodeDevices(devices);
      expect(decoded?.map((device) => device.id)).toEqual(devices.map((device) => device.id));
      for (const device of decoded ?? []) {
        expect(['join', 'device', 'recoveryLink', 'recoveryPhrase', 'unknown']).toContain(
          device.enrolledVia,
        );
      }
    },
  );

  it('keeps known fields exactly and drops what does not decode', () => {
    const device = build('Device', { label: 'Laptop', addedBy: 2, lastSeenAt: 86_400 });
    expect(
      decodeDevices([device, null, { ...device, id: -1 }, { ...device, current: 'yes' }]),
    ).toEqual([device]);
    const bare = build('Device', { label: undefined, addedBy: undefined, lastSeenAt: undefined });
    expect(decodeDevices([{ ...bare, label: 3, addedBy: 'x', lastSeenAt: -1 }])).toEqual([bare]);
    expect(decodeDevices([{ ...bare, enrolledVia: 'telepathy' }])).toEqual([
      { ...bare, enrolledVia: 'unknown' },
    ]);
    expect(decodeDevices({})).toBeUndefined();
  });
});

describe('the device endpoints', () => {
  const origin = 'https://amigos.example.com';
  const answer = (status: number, body: unknown) => ({
    get: () => Promise.reject(new Error('unused')),
    post: () => Promise.reject(new Error('unused')),
    delete: () => Promise.reject(new Error('unused')),
    send: () => Promise.resolve({ status, body }),
  });

  it('read an error answer as the server’s code, and no answer as unreachable', async () => {
    expect(await listDevices(answer(200, 'nope'), { origin, token: 't' })).toEqual({
      ok: false,
      reason: 'unexpected',
    });
    const conflict = answer(409, build('ApiError', { error: 'last_device' }));
    expect(await revokeDevice(conflict, { origin, token: 't', keyId: 1, proof: 'p' })).toEqual({
      ok: false,
      reason: 'last_device',
    });
    const down = { ...answer(0, null), send: () => Promise.reject(new Error('offline')) };
    expect(await listDevices(down, { origin, token: 't' })).toEqual({
      ok: false,
      reason: 'unreachable',
    });
  });
});
