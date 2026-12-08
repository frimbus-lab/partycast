// Image previews (ADR 0025): only bytes whose own header passes the decode bounds become
// a URL, failures show as files, and the cache keeps the most recently shown.

import { describe, expect, it, vi } from 'vitest';

import type { RestResult } from '../../connection/rest';
import type { ServerConnection } from '../../store/server-connection';
import { MAX_PREVIEW_BYTES } from './image-header';
import { MAX_PREVIEWS, PREVIEW_TIMEOUT_MS, PreviewCache } from './previews';

const ORIGIN = 'https://amigos.example';
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function png(width: number, height: number): Blob {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new Blob([bytes]);
}

/** A cache over one server whose `GET /attachments/{id}` answers with `answer(id)`. */
function cache(answer: (id: number) => Promise<RestResult<Blob>>) {
  const getBlob = vi.fn((path: string) => answer(Number(path.split('/').at(-1))));
  const connection = { rest: { getBlob } } as unknown as ServerConnection;
  const connections = { get: (origin: string) => (origin === ORIGIN ? connection : undefined) };
  let made = 0;
  const urls = { create: vi.fn(() => `blob:${++made}`), revoke: vi.fn() };
  return { previews: new PreviewCache(connections, urls), getBlob, urls };
}

describe('image previews', () => {
  it('shows an image whose header is within bounds, once, as the type it names', async () => {
    const { previews, getBlob, urls } = cache(() =>
      Promise.resolve({ ok: true, value: png(4, 3) }),
    );
    const heard = vi.fn();
    previews.subscribe(heard);
    expect(previews.get(ORIGIN, 1)).toEqual({ state: 'loading' });
    previews.load(ORIGIN, 1);
    previews.load(ORIGIN, 1);
    await flush();
    expect(previews.get(ORIGIN, 1)).toEqual({ state: 'ready', url: 'blob:1' });
    previews.load(ORIGIN, 1);
    expect(getBlob).toHaveBeenCalledTimes(1);
    // An untrusted server's file: never more bytes than a preview may be, nor without end.
    expect(getBlob).toHaveBeenCalledWith('/attachments/1', MAX_PREVIEW_BYTES, PREVIEW_TIMEOUT_MS);
    expect((urls.create.mock.calls[0] as unknown as [Blob])[0].type).toBe('image/png');
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('shows as a file what failed, is not an image, or is too large to decode', async () => {
    const answers: Record<number, RestResult<Blob>> = {
      1: { ok: false, reason: 'unreachable' },
      2: { ok: true, value: new Blob(['<svg onload="alert(1)"/>']) },
      3: { ok: true, value: png(100_000, 2) },
    };
    const { previews } = cache((id) => Promise.resolve(answers[id] as RestResult<Blob>));
    for (const id of [1, 2, 3]) {
      previews.load(ORIGIN, id);
    }
    await flush();
    for (const id of [1, 2, 3]) {
      expect(previews.get(ORIGIN, id)).toEqual({ state: 'failed' });
    }
  });

  it('asks nothing of a server it is not connected to, and survives a rejected request', async () => {
    const { previews, getBlob } = cache(() => Promise.reject(new Error('offline')));
    previews.load('https://elsewhere.example', 1);
    expect(getBlob).not.toHaveBeenCalled();
    previews.load(ORIGIN, 2);
    await flush();
    expect(previews.get(ORIGIN, 2)).toEqual({ state: 'failed' });
  });

  it('keeps the most recently shown, and lets go of a preview evicted while loading', async () => {
    const pending: ((result: RestResult<Blob>) => void)[] = [];
    const { previews, urls } = cache(() => new Promise((resolve) => pending.push(resolve)));
    for (let id = 1; id <= MAX_PREVIEWS + 1; id += 1) {
      previews.load(ORIGIN, id);
    }
    for (const resolve of pending.slice(1)) {
      resolve({ ok: true, value: png(2, 2) });
    }
    await flush();
    // The first was evicted while it loaded: its URL goes as soon as it is made.
    pending[0]?.({ ok: true, value: png(2, 2) });
    await flush();
    expect(previews.get(ORIGIN, 1)).toEqual({ state: 'loading' });
    expect(previews.get(ORIGIN, MAX_PREVIEWS + 1).state).toBe('ready');
    expect(urls.revoke).toHaveBeenCalled();
  });
});
