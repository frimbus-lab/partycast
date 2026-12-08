import { fc, test } from '@fast-check/vitest';
import { build, buildList } from '@partycast/testing';
import { describe, expect, it, vi } from 'vitest';

import type { Result, ServerSession } from '../../shared/servers';
import { FakeClock } from '../test-support/clock';
import type { HttpFetch, HttpRequest, HttpResponse } from './ports';
import { MAX_RATE_LIMIT_RETRIES, RestClient, retryAfterMs } from './rest';
import { SessionKeeper } from './session';

const ORIGIN = 'https://amigos.example.com';

function response(
  status: number,
  body: unknown = '',
  headers: Record<string, string> = {},
): HttpResponse {
  return {
    status,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

function session(token: string): Result<ServerSession> {
  const server = { origin: ORIGIN, fingerprint: 'pc1-x', name: 'Os Amigos', addedAt: 0 };
  return {
    ok: true,
    value: { server, token, expiresAt: 2 ** 40, member: build('Member'), media: [] },
  };
}

function setup(answers: HttpResponse[]) {
  const clock = new FakeClock();
  const requests: [string, HttpRequest][] = [];
  const fetch = vi.fn<HttpFetch>((url, init) => {
    requests.push([url, init]);
    const next = answers.shift();
    return next ? Promise.resolve(next) : Promise.reject(new TypeError('Failed to fetch'));
  });
  let signIns = 0;
  const signIn = vi.fn(() => Promise.resolve(session(`token-${++signIns}`)));
  const keeper = new SessionKeeper(ORIGIN, signIn, clock, { token: 'token-0', expiresAt: 2 ** 40 });
  const client = new RestClient({ origin: ORIGIN, fetch, session: keeper, clock });
  const auth = () => requests.map(([, init]) => init.headers.authorization);
  return { client, clock, requests, signIn, auth };
}

/** Lets pending promise callbacks run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('RestClient', () => {
  it('sends the bearer token to the API under the origin and decodes the body', async () => {
    const members = buildList('Member', 3);
    const { client, requests } = setup([response(200, members)]);
    expect(await client.get('/members')).toEqual({ ok: true, value: members });
    expect(requests).toEqual([
      [`${ORIGIN}/api/v1/members`, { method: 'GET', headers: { authorization: 'Bearer token-0' } }],
    ]);
  });

  it('sends JSON bodies and accepts empty answers', async () => {
    const { client, requests } = setup([response(204)]);
    expect(await client.request('PUT', '/channels/1/read', { messageId: 4 })).toEqual({
      ok: true,
      value: null,
    });
    expect(requests[0]?.[1]).toEqual({
      method: 'PUT',
      headers: { authorization: 'Bearer token-0', 'content-type': 'application/json' },
      body: '{"messageId":4}',
    });
  });

  it('signs in once on 401 and retries with the new token', async () => {
    const { client, signIn, auth } = setup([
      response(401, build('ApiError', { error: 'unauthorized' })),
      response(200, []),
    ]);
    expect(await client.get('/channels')).toEqual({ ok: true, value: [] });
    expect(signIn).toHaveBeenCalledExactlyOnceWith(ORIGIN);
    expect(auth()).toEqual(['Bearer token-0', 'Bearer token-1']);
  });

  it('gives up when the new token is rejected too', async () => {
    const rejected = () => response(401, build('ApiError', { error: 'unauthorized' }));
    const { client, signIn } = setup([rejected(), rejected(), response(200, [])]);
    expect(await client.get('/channels')).toEqual({ ok: false, reason: 'unauthorized' });
    expect(signIn).toHaveBeenCalledOnce();
  });

  it('reports why signing in again failed', async () => {
    const { client, signIn } = setup([response(401, build('ApiError', { error: 'unauthorized' }))]);
    signIn.mockResolvedValueOnce({ ok: false, reason: 'not_a_member' });
    expect(await client.get('/me')).toEqual({ ok: false, reason: 'not_a_member' });
  });

  it('waits out Retry-After on 429, then retries', async () => {
    const limited = response(429, build('ApiError', { error: 'rate_limited' }), {
      'retry-after': '3',
    });
    const { client, clock, requests } = setup([limited, response(200, [])]);
    const result = client.get('/members');
    await settle();
    expect(clock.pending()).toEqual([3_000]);
    clock.advance(2_999);
    await settle();
    expect(requests).toHaveLength(1);
    clock.advance(1);
    expect(await result).toEqual({ ok: true, value: [] });
    expect(requests).toHaveLength(2);
  });

  it('reports rate_limited after a few waits, or when the wait is too long', async () => {
    const limited = (seconds: string) => response(429, '', { 'retry-after': seconds });
    const many = setup(Array.from({ length: MAX_RATE_LIMIT_RETRIES + 1 }, () => limited('0')));
    const pending = many.client.get('/members');
    for (let wait = 0; wait < MAX_RATE_LIMIT_RETRIES; wait += 1) {
      await settle();
      many.clock.advance(0);
    }
    expect(await pending).toEqual({ ok: false, reason: 'rate_limited' });
    expect(many.requests).toHaveLength(MAX_RATE_LIMIT_RETRIES + 1);

    const long = setup([limited('3600')]);
    expect(await long.client.get('/members')).toEqual({ ok: false, reason: 'rate_limited' });
  });

  it('turns network errors, unknown codes and broken bodies into failures', async () => {
    expect(await setup([]).client.get('/me')).toEqual({ ok: false, reason: 'unreachable' });
    const unknown = setup([response(418, { error: 'teapot', message: '' })]);
    expect(await unknown.client.get('/me')).toEqual({ ok: false, reason: 'internal' });
    expect(await setup([response(502, '<html>')]).client.get('/me')).toEqual({
      ok: false,
      reason: 'server_down',
    });
    expect(await setup([response(500, '')]).client.get('/me')).toEqual({
      ok: false,
      reason: 'unexpected',
    });
    expect(
      await setup([response(403, build('ApiError', { error: 'forbidden' }))]).client.get('/me'),
    ).toEqual({
      ok: false,
      reason: 'forbidden',
    });
  });
});

describe('RestClient behind a proxy, and with a deadline', () => {
  test.prop([fc.constantFrom(502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530)])(
    'reads a proxy page, or an empty answer, saying the server is down as server_down',
    async (status) => {
      const html = '<!DOCTYPE html><title>Bad gateway</title>';
      expect(await setup([response(status, html)]).client.get('/me')).toEqual({
        ok: false,
        reason: 'server_down',
      });
      expect(await setup([response(status, '')]).client.get('/me')).toMatchObject({
        reason: 'server_down',
      });
    },
  );

  it('still reads the server’s own 503 busy as busy', async () => {
    const busy = response(503, build('ApiError', { error: 'busy' }));
    expect(await setup([busy]).client.get('/me')).toEqual({ ok: false, reason: 'busy' });
  });

  it('gives up on a request as unreachable once its deadline passes', async () => {
    // A server that never answers: only the request's own signal ends the wait, so a
    // deadline that was dropped leaves this test waiting until it times out.
    const signals: (AbortSignal | undefined)[] = [];
    const fetch: HttpFetch = (_url, init) => {
      signals.push(init.signal);
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    };
    const clock = new FakeClock();
    const signIn = vi.fn(() => Promise.resolve(session('token-1')));
    const keeper = new SessionKeeper(ORIGIN, signIn, clock, { token: 't', expiresAt: 2 ** 40 });
    const client = new RestClient({ origin: ORIGIN, fetch, session: keeper, clock });
    const result = await client.request('POST', '/x', { a: 1 }, { timeoutMs: 5 });
    expect(result).toEqual({ ok: false, reason: 'unreachable' });
    expect(signals[0]?.reason).toMatchObject({ name: 'TimeoutError' });
  });

  it('sets no deadline on a request that asks for none', async () => {
    const { client, requests } = setup([]);
    await client.get('/me');
    expect(requests[0]?.[1].signal).toBeUndefined();
  });
});

describe('RestClient with binary bodies', () => {
  const binary = (status: number, blob: Blob): HttpResponse => ({
    ...response(status),
    blob: () => Promise.resolve(blob),
  });

  it('uploads a blob with its own type and decodes the JSON answer', async () => {
    const png = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    const { client, requests } = setup([response(201, { avatar: 'a' })]);
    expect(await client.upload('/avatars', png)).toEqual({ ok: true, value: { avatar: 'a' } });
    expect(requests[0]?.[1]).toEqual({
      method: 'POST',
      headers: { authorization: 'Bearer token-0', 'content-type': 'image/png' },
      body: png,
    });
  });

  it('labels an untyped blob as plain bytes', async () => {
    const { client, requests } = setup([response(201, {})]);
    await client.upload('/avatars', new Blob(['x']));
    expect(requests[0]?.[1].headers['content-type']).toBe('application/octet-stream');
  });

  it('reads a binary answer within its size limit', async () => {
    const blob = new Blob([new Uint8Array(8)], { type: 'image/png' });
    expect(await setup([binary(200, blob)]).client.getBlob('/avatars/x', 8, 1_000)).toEqual({
      ok: true,
      value: blob,
    });
    expect(await setup([binary(200, blob)]).client.getBlob('/avatars/x', 7, 1_000)).toEqual({
      ok: false,
      reason: 'unexpected',
    });
  });

  /** A 200 whose body arrives in `chunks`, with `headers`; records whether it was cancelled. */
  function streamed(chunks: number[], headers: Record<string, string> = {}) {
    const state = { cancelled: false };
    const sizes = [...chunks];
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const size = sizes.shift();
        if (size === undefined) {
          controller.close();
        } else {
          controller.enqueue(new Uint8Array(size));
        }
      },
      cancel() {
        state.cancelled = true;
      },
    });
    return { answer: { ...response(200, '', headers), body }, state };
  }

  it('reads a streamed body within the limit, typed as the server says, before a deadline', async () => {
    const { answer } = streamed([3, 4], { 'content-type': 'image/png' });
    const { client, requests } = setup([answer]);
    const result = await client.getBlob('/avatars/x', 8, 1_000);
    expect(result.ok && [result.value.size, result.value.type]).toEqual([7, 'image/png']);
    expect(requests[0]?.[1].signal).toBeInstanceOf(AbortSignal);
  });

  it('stops reading as soon as a body is known to be too large', async () => {
    const declared = streamed([4], { 'content-length': '9' });
    expect(await setup([declared.answer]).client.getBlob('/x', 8, 1_000)).toEqual({
      ok: false,
      reason: 'unexpected',
    });
    expect(declared.state.cancelled).toBe(true);
    const endless = streamed([4, 4, 4, 4, 4]);
    expect(await setup([endless.answer]).client.getBlob('/x', 8, 1_000)).toMatchObject({
      reason: 'unexpected',
    });
    expect(endless.state.cancelled).toBe(true);
  });

  it('reads an error answer as its error code, and a lost body as unreachable', async () => {
    const missing = response(404, build('ApiError', { error: 'not_found' }));
    expect(await setup([missing]).client.getBlob('/avatars/x', 8, 1_000)).toEqual({
      ok: false,
      reason: 'not_found',
    });
    expect(await setup([response(200, '')]).client.getBlob('/x', 8, 1_000)).toMatchObject({
      reason: 'unexpected',
    });
    const lost = { ...response(200), blob: () => Promise.reject(new TypeError('aborted')) };
    expect(await setup([lost]).client.getBlob('/x', 8, 1_000)).toEqual({
      ok: false,
      reason: 'unreachable',
    });
  });
});

describe('retryAfterMs', () => {
  test.prop([fc.integer({ min: 0, max: 999_999 })])('reads whole seconds', (seconds) => {
    expect(retryAfterMs(` ${seconds} `)).toBe(seconds * 1000);
  });

  it('falls back to one second for anything else', () => {
    for (const header of [null, '', '-1', '1.5', 'Wed, 21 Oct 2026 07:28:00 GMT', '9999999']) {
      expect(retryAfterMs(header)).toBe(1_000);
    }
  });
});
