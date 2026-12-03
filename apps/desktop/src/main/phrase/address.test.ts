// Reaching a server by what the person typed: a link pins as always; an address alone is
// pinned after a native question naming its identity, `https` only (or `http` on a
// loopback host); an origin already pinned keeps its pin.

import { describe, expect, it, vi } from 'vitest';

import { FakeServer } from '../test-support/fake-server';
import { originOf, pinAddress } from './address';
import { addressText } from './address-text';

function ports(server: FakeServer, answer = true, pinned?: string) {
  const confirm = vi.fn(() => Promise.resolve(answer));
  const registry = {
    get: (origin: string) =>
      origin === server.origin && pinned ? ({ fingerprint: pinned } as never) : undefined,
  };
  return { network: server, registry, confirm };
}

describe('originOf', () => {
  it('reads a host, a host and port, or an origin written out', () => {
    expect(originOf('amigos.example.com')).toBe('https://amigos.example.com');
    expect(originOf('amigos.example.com:8443')).toBe('https://amigos.example.com:8443');
    expect(originOf('https://amigos.example.com/')).toBe('https://amigos.example.com');
    expect(originOf('http://localhost:8080')).toBe('http://localhost:8080');
  });

  it('refuses plain http elsewhere, paths, queries, credentials and anything not an address', () => {
    for (const text of [
      'http://amigos.example.com',
      'https://amigos.example.com/path',
      'https://amigos.example.com/?x',
      'https://ana@amigos.example.com',
      'ftp://amigos.example.com',
      'amigos example',
      '',
    ]) {
      expect(originOf(text), text).toBeUndefined();
    }
  });
});

describe('pinAddress', () => {
  it('pins an invitation link without asking', async () => {
    const server = new FakeServer('https://amigos.example.com');
    const { confirm, ...rest } = ports(server);
    const link = `${server.origin}/i/welcome#${server.fingerprint}`;
    const pin = await pinAddress({ ...rest, confirm })(link);
    expect(pin).toEqual({
      ok: true,
      value: { origin: server.origin, fingerprint: server.fingerprint },
    });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks before pinning an address on first contact, and sends nothing else first', async () => {
    const server = new FakeServer('https://amigos.example.com');
    const asked = ports(server);
    const pin = await pinAddress(asked)('amigos.example.com');
    expect(pin).toEqual({
      ok: true,
      value: { origin: server.origin, fingerprint: server.fingerprint },
    });
    expect(asked.confirm).toHaveBeenCalledWith({
      name: server.name,
      origin: server.origin,
      fingerprint: server.fingerprint,
    });
    expect(server.received.challenge).toEqual([]);
    expect(await pinAddress(ports(server, false))('amigos.example.com')).toEqual({
      ok: false,
      reason: 'cancelled',
    });
  });

  it('keeps the pin of an origin already pinned, and refuses what is not an address', async () => {
    const server = new FakeServer('https://amigos.example.com');
    const pinned = ports(server, true, 'pc1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(await pinAddress(pinned)('amigos.example.com')).toEqual({
      ok: true,
      value: { origin: server.origin, fingerprint: 'pc1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    });
    expect(pinned.confirm).not.toHaveBeenCalled();
    expect(await pinAddress(pinned)('http://amigos.example.com')).toEqual({
      ok: false,
      reason: 'invalid_link',
    });
  });
});

describe('addressText', () => {
  it('names the community, the address and the identity, in both languages', () => {
    const question = {
      name: 'Os Amigos',
      origin: 'https://amigos.example.com',
      fingerprint: 'pc1-x',
    };
    for (const locale of ['en', 'pt-BR'] as const) {
      const text = addressText(locale, question);
      expect(text.message).toContain('Os Amigos');
      expect(text.detail).toContain(question.origin);
      expect(text.detail).toContain(question.fingerprint);
      expect(text.buttons).toHaveLength(2);
    }
  });
});
