import { randomBytes } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { memberPublicKey, proveStepUp } from '../member-keys';
import { FakeServer } from '../test-support/fake-server';
import { type StepUpQuestion, StepUpService } from './step-up';

const question: StepUpQuestion = {
  action: 'revokeDevice',
  device: 'Laptop',
  current: false,
  servers: ['Os Amigos'],
};

function setUp(answer: boolean) {
  const server = new FakeServer('https://amigos.example.com');
  const seed = new Uint8Array(randomBytes(32));
  const confirm = vi.fn(() => Promise.resolve(answer));
  const sign = vi.fn(proveStepUp.bind(null, seed));
  const stepUp = new StepUpService({ network: server, confirm, sign });
  const target = { origin: server.origin, fingerprint: server.fingerprint, serverKey: server.key };
  return { server, seed, confirm, sign, stepUp, target };
}

describe('StepUpService', () => {
  it('asks first, then signs a proof over a fresh challenge that the server accepts', async () => {
    const { server, seed, confirm, stepUp, target } = setUp(true);
    const key = memberPublicKey(seed, server.fingerprint);
    server.devices.enroll(key, 1);
    const other = server.devices.enroll(memberPublicKey(randomBytes(32), server.fingerprint), 1);
    const grant = await stepUp.authorize(question);
    expect(confirm).toHaveBeenCalledWith(question);
    expect(server.received.challenge).toEqual([]);
    const proof = await grant?.proof(target, { action: 'revokeDevice', keyId: other });
    expect(server.received.challenge).toHaveLength(1);
    const url = `${server.origin}/api/v1/me/devices/${other}`;
    const token = server.devices.issue(key);
    const request = { method: 'DELETE', url, token, proof: proof?.ok ? proof.value : '' } as const;
    expect((await server.send(request)).status).toBe(204);
    // A proof works once: the server took its challenge.
    expect((await server.send(request)).status).toBe(401);
  });

  it('signs nothing and asks for no challenge when the person declines', async () => {
    const { server, sign, stepUp } = setUp(false);
    expect(await stepUp.authorize(question)).toBeNull();
    expect(sign).not.toHaveBeenCalled();
    expect(server.received.challenge).toEqual([]);
  });

  it('signs nothing for a server that cannot prove its key', async () => {
    const { server, sign, stepUp, target } = setUp(true);
    const impostor = new FakeServer(server.origin);
    const grant = await stepUp.authorize(question);
    const proof = await grant?.proof(
      { ...target, serverKey: impostor.key },
      {
        action: 'deviceInvitation',
      },
    );
    expect(proof).toEqual({ ok: false, reason: 'proof_invalid' });
    expect(sign).not.toHaveBeenCalled();
  });

  it('signs a queued revocation again without asking', async () => {
    const { confirm, stepUp, target } = setUp(true);
    const proof = await stepUp.confirmed().proof(target, { action: 'revokeDevice', keyId: 1 });
    expect(proof.ok).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });
});
