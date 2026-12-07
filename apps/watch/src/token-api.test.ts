import type { ErrorCode, WatchToken } from '@partycast/protocol';
import { build, type Overrides, wire } from '@partycast/testing';
import { describe, expect, it, vi } from 'vitest';

import { grantOf, httpTokenApi, TOKEN_PATH } from './token-api';

const ORIGIN = 'https://amigos.example.com';
const CODE = 'mfrggzdfmztwq2lknnwg23tpob';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** An answer the page can use: it needs a token, a nickname and a server name, each non-empty. */
const usable = (overrides: Overrides<WatchToken> = {}) =>
  build('WatchToken', {
    token: 'a-livekit-token',
    nickname: 'Bia',
    serverName: 'Os Amigos',
    livekitUrl: undefined,
    ...overrides,
  });

function api(answer: () => Response | Promise<Response>) {
  const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(answer()));
  return { fetcher, api: httpTokenApi(fetcher, ORIGIN) };
}

describe('the token request', () => {
  it('sends the code and the name in its body only, to its own origin', async () => {
    const { fetcher, api: tokens } = api(() => json(200, usable()));
    await tokens.request(CODE, 'Ana');
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe(`${ORIGIN}${TOKEN_PATH}`);
    expect(String(url)).not.toContain(CODE);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ code: CODE, name: 'Ana' });
    expect(init?.credentials).toBe('omit');
    expect(init?.referrerPolicy).toBe('no-referrer');
    expect(JSON.stringify(init?.headers)).not.toContain(CODE);
  });

  it('answers the grant, connecting to the page’s own origin when no LiveKit is named', async () => {
    const body = usable();
    const { api: tokens } = api(() => json(200, body));
    expect(await tokens.request(CODE, 'Ana')).toEqual({
      ok: true,
      grant: {
        token: body.token,
        url: ORIGIN,
        nickname: body.nickname,
        serverName: body.serverName,
      },
    });
  });

  it('connects to the LiveKit the server names', async () => {
    const body = usable({ livekitUrl: 'wss://media.example.com' });
    const { api: tokens } = api(() => json(200, body));
    const result = await tokens.request(CODE, 'Ana');
    expect(result.ok && result.grant.url).toBe('wss://media.example.com');
  });

  it.each<[number, ErrorCode, string]>([
    [404, 'not_found', 'unknown'],
    [409, 'watch_full', 'full'],
    [403, 'feature_disabled', 'disabled'],
    [400, 'bad_request', 'refused'],
    [429, 'rate_limited', 'limited'],
    [500, 'internal', 'unreachable'],
    [502, 'internal', 'unreachable'],
  ])('maps %i %s to %s', async (status, error, failure) => {
    const { api: tokens } = api(() => json(status, build('ApiError', { error })));
    expect(await tokens.request(CODE, 'Ana')).toEqual({ ok: false, failure });
  });

  it('cannot reach a server that is offline', async () => {
    const { api: tokens } = api(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await tokens.request(CODE, 'Ana')).toEqual({ ok: false, failure: 'unreachable' });
  });

  it('cannot use an answer that is not JSON', async () => {
    const { api: tokens } = api(() => new Response('<html>', { status: 200 }));
    expect(await tokens.request(CODE, 'Ana')).toEqual({ ok: false, failure: 'unreachable' });
  });
});

describe('a successful answer', () => {
  it.each([
    ['no body', null],
    ['a string', 'token'],
    ['no token', { ...usable(), token: undefined }],
    ['an empty token', usable({ token: '' })],
    ['no nickname', { ...usable(), nickname: undefined }],
    ['a numeric server name', { ...usable(), serverName: 7 }],
    ['a script URL', usable({ livekitUrl: 'javascript:alert(1)' })],
    ['a relative URL', usable({ livekitUrl: '/rtc' })],
  ])('is unusable with %s', (_case, body) => {
    expect(grantOf(body, ORIGIN)).toEqual({ ok: false, failure: 'unreachable' });
  });

  it('uses the page’s origin when the LiveKit URL is null', () => {
    const body = wire.build('WatchToken', {
      token: 'a-livekit-token',
      nickname: 'Bia',
      serverName: 'Os Amigos',
      livekitUrl: null,
    });
    const result = grantOf(body, ORIGIN);
    expect(result.ok && result.grant.url).toBe(ORIGIN);
  });
});
