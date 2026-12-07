// The server's watch-token endpoint, behind an interface so that the page's logic is tested
// without a server and a change to the endpoint's contract touches this file alone.
//
// `POST /api/v1/watch-tokens` with `{ code, name }` and no session answers a LiveKit token
// for the watch room, the sharing member's nickname and the server's name, and the LiveKit
// URL when it is not this server's own (which proxies LiveKit signaling under `/rtc`).

import type { CreateWatchToken, WatchToken } from '@partycast/protocol';

export const TOKEN_PATH = '/api/v1/watch-tokens';

/** What a guest needs to join the watch room. */
export interface WatchGrant {
  readonly token: string;
  /** Where LiveKit's signaling is: the server's own origin unless it names another. */
  readonly url: string;
  /** The sharing member's nickname. */
  readonly nickname: string;
  readonly serverName: string;
}

/**
 * Why there is no token: the link is unknown, malformed or ended; the stream is full; the
 * server does not offer watching; the name was refused; too many attempts; or the server
 * could not be reached or answered something unexpected.
 */
export type TokenFailure = 'unknown' | 'full' | 'disabled' | 'refused' | 'limited' | 'unreachable';

export type TokenResult =
  | { readonly ok: true; readonly grant: WatchGrant }
  | { readonly ok: false; readonly failure: TokenFailure };

export interface TokenApi {
  request(code: string, name: string): Promise<TokenResult>;
}

const failed = (failure: TokenFailure): TokenResult => ({ ok: false, failure });

/** The failure an error status means. */
export function failureOf(status: number): TokenFailure {
  switch (status) {
    case 400:
      return 'refused';
    case 403:
      return 'disabled';
    case 404:
      return 'unknown';
    case 409:
      return 'full';
    case 429:
      return 'limited';
    default:
      return 'unreachable';
  }
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** A URL LiveKit can be reached at: `https`, `wss`, or plain ones for a loopback test server. */
function isLiveKitUrl(value: unknown): value is string {
  return (
    isText(value) && URL.canParse(value) && /^(https|wss|http|ws):$/.test(new URL(value).protocol)
  );
}

/** The grant in a successful answer's body, if it has every field it needs. */
export function grantOf(body: unknown, origin: string): TokenResult {
  if (typeof body !== 'object' || body === null) {
    return failed('unreachable');
  }
  // Checked field by field: a server that answers something else is unreachable to the page.
  const { token, livekitUrl, nickname, serverName } = body as {
    readonly [K in keyof WatchToken]?: unknown;
  };
  const url = livekitUrl === undefined || livekitUrl === null ? origin : livekitUrl;
  if (!(isText(token) && isText(nickname) && isText(serverName) && isLiveKitUrl(url))) {
    return failed('unreachable');
  }
  return { ok: true, grant: { token, url, nickname, serverName } };
}

/** The endpoint on `origin`, the page's own, through `fetcher`. The code is only in the body. */
export function httpTokenApi(fetcher: typeof fetch, origin: string): TokenApi {
  const endpoint = new URL(TOKEN_PATH, origin).href;
  return {
    async request(code, name) {
      try {
        const response = await fetcher(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code, name } satisfies CreateWatchToken),
          cache: 'no-store',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
        });
        return response.ok
          ? grantOf(await response.json(), origin)
          : failed(failureOf(response.status));
      } catch {
        // Offline, refused, or a body that is not JSON: the page offers to try again.
        return failed('unreachable');
      }
    },
  };
}
