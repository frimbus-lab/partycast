// What the person typed to recover: a link pins as always, without reaching anything; an
// address goes to the shared reach (`servers/reach.ts`), whose answer is passed on.

import { formatRecoveryLink } from '@partycast/identity';
import { describe, expect, it, vi } from 'vitest';

import { failure, success } from '../servers/result';
import { FakeServer } from '../test-support/fake-server';
import { pinAddress } from './address';

const server = new FakeServer('https://amigos.example.com');
const pin = { origin: server.origin, fingerprint: server.fingerprint };

describe('pinAddress', () => {
  it('pins an invitation or recovery link without reaching the server', async () => {
    const reach = vi.fn();
    const links = [
      `${server.origin}/i/welcome#${server.fingerprint}`,
      formatRecoveryLink({ ...pin, code: 'a'.repeat(26) }),
    ];
    for (const link of links) {
      expect(await pinAddress({ reach })(` ${link} `)).toEqual(success(pin));
    }
    expect(reach).not.toHaveBeenCalled();
  });

  it('reaches an address, trimmed, and passes the answer on', async () => {
    const reach = vi.fn(() => Promise.resolve(success(pin)));
    expect(await pinAddress({ reach })(' amigos.example.com\n')).toEqual(success(pin));
    expect(reach).toHaveBeenCalledWith('amigos.example.com');
    const refused = pinAddress({ reach: () => Promise.resolve(failure('cancelled')) });
    expect(await refused('amigos.example.com')).toEqual(failure('cancelled'));
  });
});
