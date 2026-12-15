import { build } from '@partycast/testing';
import { describe, expect, it, vi } from 'vitest';

import type { Result, ServerSession } from '../../shared/servers';
import { FakeClock } from '../test-support/clock';
import { SessionKeeper } from './session';

const ORIGIN = 'https://amigos.example.com';

function signedIn(token: string, expiresAt: number): Result<ServerSession> {
  const server = { origin: ORIGIN, fingerprint: 'pc1-x', name: 'Os Amigos', addedAt: 0 };
  return { ok: true, value: { server, token, expiresAt, member: build('Member'), media: [] } };
}

describe('SessionKeeper', () => {
  it('signs in when it has no token, then reuses it until shortly before expiry', async () => {
    const clock = new FakeClock(1_000_000);
    const signIn = vi.fn(() => Promise.resolve(signedIn('fresh', 1_000 + 3_600)));
    const keeper = new SessionKeeper(ORIGIN, signIn, clock);
    expect(await keeper.token()).toEqual({ ok: true, token: 'fresh' });
    expect(await keeper.token()).toEqual({ ok: true, token: 'fresh' });
    expect(signIn).toHaveBeenCalledOnce();
    // A minute before it expires, to the millisecond.
    clock.advance(3_600_000 - 60_000 - 1);
    await keeper.token();
    expect(signIn).toHaveBeenCalledOnce();
    clock.advance(1);
    await keeper.token();
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it('shares one sign-in between concurrent refreshes', async () => {
    const signIn = vi.fn(() => Promise.resolve(signedIn('new', 2 ** 40)));
    const keeper = new SessionKeeper(ORIGIN, signIn, new FakeClock(), {
      token: 'old',
      expiresAt: 2 ** 40,
    });
    const results = await Promise.all([
      keeper.refresh('old'),
      keeper.refresh('old'),
      keeper.token(),
    ]);
    expect(results).toEqual([
      { ok: true, token: 'new' },
      { ok: true, token: 'new' },
      { ok: true, token: 'new' },
    ]);
    expect(signIn).toHaveBeenCalledOnce();
  });

  it('keeps a fresh token when a request that used an older one is rejected late', async () => {
    const signIn = vi.fn(() => Promise.resolve(signedIn('newer', 2 ** 40)));
    const keeper = new SessionKeeper(ORIGIN, signIn, new FakeClock(), {
      token: 'old',
      expiresAt: 2 ** 40,
    });
    expect(await keeper.refresh('old')).toEqual({ ok: true, token: 'newer' });
    expect(await keeper.refresh('old')).toEqual({ ok: true, token: 'newer' });
    expect(signIn).toHaveBeenCalledOnce();
    expect(await keeper.refresh('newer')).toEqual({ ok: true, token: 'newer' });
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it('passes failures on, and reads a rejected bridge call as unexpected', async () => {
    const signIn = vi
      .fn<() => Promise<Result<ServerSession>>>()
      .mockResolvedValueOnce({ ok: false, reason: 'incompatible', update: 'server' })
      .mockRejectedValueOnce(new Error('IPC gone'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const keeper = new SessionKeeper(ORIGIN, signIn, new FakeClock());
    expect(await keeper.token()).toEqual({ ok: false, reason: 'incompatible', update: 'server' });
    expect(await keeper.token()).toEqual({ ok: false, reason: 'unexpected' });
  });
});
