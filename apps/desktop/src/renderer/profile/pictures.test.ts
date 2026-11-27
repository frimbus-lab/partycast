import { describe, expect, it, vi } from 'vitest';

import type { RestResult } from '../connection/rest';
import type { ServerConnection } from '../store/server-connection';
import type { ServerConnections } from '../store/server-connections';
import { MAX_PICTURES, PictureCache } from './pictures';

const ORIGIN = 'https://amigos.example.com';
const digest = (index: number) => index.toString(16).padStart(64, '0');
const png = () => new Blob([new Uint8Array([1])], { type: 'image/png' });

/** Servers whose picture downloads answer `answer`, and that can connect or be left. */
function setup(answer: (path: string) => Promise<RestResult<Blob>>) {
  const listeners = new Set<() => void>();
  let state = 'connected';
  const getBlob = vi.fn((path: string) => answer(path));
  const connection = {
    server: { origin: ORIGIN },
    rest: { getBlob },
    getState: () => ({ status: { state } }),
  } as unknown as ServerConnection;
  let list = [connection];
  const connections: Pick<ServerConnections, 'get' | 'list' | 'subscribe'> = {
    get: (origin) => list.find((entry) => entry.server.origin === origin),
    list: () => list,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const urls = { create: vi.fn(() => `blob:${urls.create.mock.calls.length}`), revoke: vi.fn() };
  const cache = new PictureCache(connections, urls);
  const change = (next: { state?: string; left?: boolean }) => {
    state = next.state ?? state;
    list = next.left ? [] : list;
    for (const listener of listeners) {
      listener();
    }
  };
  return { cache, getBlob, urls, change };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('PictureCache', () => {
  it('fetches a PNG once, and never asks again for one the server lacks or sends wrong', async () => {
    const answers: Record<string, RestResult<Blob>> = {
      [`/avatars/${digest(1)}`]: { ok: true, value: png() },
      [`/avatars/${digest(2)}`]: { ok: false, reason: 'not_found' },
      [`/avatars/${digest(3)}`]: {
        ok: true,
        value: new Blob(['<svg/>'], { type: 'image/svg+xml' }),
      },
    };
    const { cache, getBlob } = setup((path) => Promise.resolve(answers[path] as RestResult<Blob>));
    for (const index of [1, 2, 3, 1, 2, 3]) {
      cache.load(ORIGIN, digest(index));
      await settle();
    }
    expect(getBlob).toHaveBeenCalledTimes(3);
    expect(cache.url(ORIGIN, digest(1))).toBe('blob:1');
    expect([cache.url(ORIGIN, digest(2)), cache.url(ORIGIN, digest(3))]).toEqual([
      undefined,
      undefined,
    ]);
    cache.load(ORIGIN, 'not a digest');
    cache.load('https://unknown.example', digest(4));
    expect(getBlob).toHaveBeenCalledTimes(3);
  });

  it('retries a picture that failed on the way once its server reconnects', async () => {
    const results: Promise<RestResult<Blob>>[] = [
      Promise.reject(new TypeError('network')),
      Promise.resolve({ ok: false, reason: 'busy' }),
      Promise.resolve({ ok: true, value: png() }),
    ];
    const { cache, getBlob, change } = setup(() => results.shift() as Promise<RestResult<Blob>>);
    cache.load(ORIGIN, digest(1));
    await settle();
    change({ state: 'connecting' });
    expect(getBlob).toHaveBeenCalledTimes(1);
    change({ state: 'connected' });
    await settle();
    change({ state: 'connected' });
    await settle();
    expect(getBlob).toHaveBeenCalledTimes(3);
    expect(cache.url(ORIGIN, digest(1))).toBe('blob:1');
  });

  it('keeps the most recently shown pictures, letting go of the oldest', async () => {
    const { cache, urls } = setup(() => Promise.resolve({ ok: true, value: png() }));
    for (let index = 0; index < MAX_PICTURES; index += 1) {
      cache.load(ORIGIN, digest(index));
    }
    await settle();
    cache.load(ORIGIN, digest(0));
    cache.load(ORIGIN, digest(MAX_PICTURES));
    await settle();
    expect(cache.url(ORIGIN, digest(0))).toBe('blob:1');
    expect(cache.url(ORIGIN, digest(1))).toBeUndefined();
    expect(urls.revoke).toHaveBeenCalledWith('blob:2');
  });

  it('stops retrying the pictures of a server that was left', async () => {
    const { cache, getBlob, change } = setup(() =>
      Promise.resolve({ ok: false, reason: 'unreachable' }),
    );
    cache.load(ORIGIN, digest(1));
    await settle();
    change({ left: true });
    change({ state: 'connected' });
    expect(getBlob).toHaveBeenCalledTimes(1);
    cache.touch(ORIGIN, digest(1));
    expect(cache.url(ORIGIN, digest(1))).toBeUndefined();
  });

  it('keeps no picture that arrives after its server was left', async () => {
    let answer = (_: RestResult<Blob>) => {};
    const { cache, urls, change } = setup(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    cache.load(ORIGIN, digest(1));
    change({ left: true });
    answer({ ok: true, value: png() });
    await settle();
    expect(cache.url(ORIGIN, digest(1))).toBeUndefined();
    expect(urls.create).not.toHaveBeenCalled();
  });

  it('lets go of the pictures of a server that was left', async () => {
    const { cache, urls, change } = setup(() => Promise.resolve({ ok: true, value: png() }));
    const seen = vi.fn();
    cache.subscribe(seen);
    cache.load(ORIGIN, digest(1));
    await settle();
    change({ left: true });
    expect(cache.url(ORIGIN, digest(1))).toBeUndefined();
    expect(urls.revoke).toHaveBeenCalledWith('blob:1');
    expect(seen).toHaveBeenCalledTimes(2);
  });
});
