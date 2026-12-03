import { describe, expect, it, vi } from 'vitest';

import type { Result } from '../../shared/servers';
import { type DeliveryPorts, deliverQueued, revokeOutcome } from './delivery';
import type { PendingRevocation } from './queue-file';
import type { StepUpGrant } from './step-up';

const revocation: PendingRevocation = {
  origin: 'https://amigos.example.com',
  fingerprint: `pc1-${'a'.repeat(32)}`,
  name: 'Os Amigos',
  keyId: 2,
  label: null,
  deviceId: null,
  self: false,
  attempts: 1,
  nextAt: 0,
};

const grant: StepUpGrant = { proof: () => Promise.resolve({ ok: true, value: 'proof' }) };

/** Ports whose session answers every call with `result`. */
function ports(result: Result<null>): DeliveryPorts {
  const unused = () => Promise.reject(new Error('unused'));
  return {
    network: { get: unused, post: unused, delete: unused, send: unused },
    sessions: { run: <T>() => Promise.resolve(result as Result<T>) },
  };
}

describe('revokeOutcome', () => {
  it('reads each answer', () => {
    expect(revokeOutcome({ ok: true, value: null }, false)).toEqual({ outcome: 'done' });
    expect(revokeOutcome({ ok: false, reason: 'not_found' }, false)).toEqual({ outcome: 'done' });
    expect(revokeOutcome({ ok: false, reason: 'device_revoked' }, true)).toEqual({
      outcome: 'done',
    });
    expect(revokeOutcome({ ok: false, reason: 'device_revoked' }, false)).toEqual({
      outcome: 'failed',
      reason: 'device_revoked',
    });
    expect(revokeOutcome({ ok: false, reason: 'last_device' }, true)).toEqual({
      outcome: 'lastDevice',
    });
    expect(revokeOutcome({ ok: false, reason: 'unreachable' }, true)).toEqual({
      outcome: 'pending',
    });
    expect(revokeOutcome({ ok: false, reason: 'busy' }, true)).toEqual({ outcome: 'pending' });
  });
});

describe('deliverQueued', () => {
  it('is done, retried, or dropped with a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await deliverQueued(ports({ ok: true, value: null }), revocation, grant)).toBe('done');
    expect(
      await deliverQueued(ports({ ok: false, reason: 'server_down' }), revocation, grant),
    ).toBe('retry');
    expect(await deliverQueued(ports({ ok: false, reason: 'forbidden' }), revocation, grant)).toBe(
      'drop',
    );
    expect(
      await deliverQueued(ports({ ok: false, reason: 'last_device' }), revocation, grant),
    ).toBe('drop');
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
