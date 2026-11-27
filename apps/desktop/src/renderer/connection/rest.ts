// HTTP client for one server's API (docs/spec/chat.md), typed from @partycast/protocol.
// It sends the bearer token, signs in once more on 401, and waits out `Retry-After` on
// 429 a few times before giving up. Failures are values, as over the bridge: no answer
// (or none in time) is `unreachable`, and a proxy's page saying the server behind it is
// down is `server_down`.

import { API_V1 } from '@partycast/protocol';

import { decodeErrorCode, isGatewayFailure } from '../../shared/error-code';
import type { ServerFailure } from '../../shared/servers';
import type { Clock, HttpFetch, HttpResponse } from './ports';
import type { SessionKeeper } from './session';

/** How many 429 answers to wait out before reporting `rate_limited`. */
export const MAX_RATE_LIMIT_RETRIES = 2;
/** A longer `Retry-After` is reported rather than waited out. */
export const MAX_RETRY_AFTER_MS = 30_000;
/** When a 429 has no usable `Retry-After`. */
const DEFAULT_RETRY_AFTER_MS = 1_000;

export type RestResult<T> =
  | { readonly ok: true; readonly value: T }
  | ({ readonly ok: false } & ServerFailure);

export interface RestOptions {
  readonly origin: string;
  readonly fetch: HttpFetch;
  readonly session: SessionKeeper;
  readonly clock: Clock;
}

export interface RequestOptions {
  /** Gives up after this long, as `unreachable`; a request may otherwise wait forever. */
  readonly timeoutMs?: number;
}

interface Call extends RequestOptions {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

type Attempt =
  | { readonly ok: true; readonly response: HttpResponse }
  | ({ readonly ok: false } & ServerFailure);

export class RestClient {
  constructor(private readonly options: RestOptions) {}

  get<T>(path: string): Promise<RestResult<T>> {
    return this.request<T>('GET', path);
  }

  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    options: RequestOptions = {},
  ): Promise<RestResult<T>> {
    const call: Call = { method, path, body, ...options };
    let token = await this.options.session.token();
    let refreshed = false;
    for (let waits = 0; ; ) {
      if (!token.ok) {
        return token;
      }
      const attempt = await this.send(call, token.token);
      if (!attempt.ok) {
        return attempt;
      }
      const { response } = attempt;
      if (response.status === 401 && !refreshed) {
        refreshed = true;
        token = await this.options.session.refresh(token.token);
      } else if (response.status === 429) {
        if (waits >= MAX_RATE_LIMIT_RETRIES || !(await this.waitToRetry(response))) {
          return { ok: false, reason: 'rate_limited' };
        }
        waits += 1;
      } else {
        return decode<T>(response);
      }
    }
  }

  private async send({ method, path, body, timeoutMs }: Call, token: string): Promise<Attempt> {
    const headers: Record<string, string> = { authorization: `Bearer ${token}` };
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    const init = {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(timeoutMs === undefined ? {} : { signal: AbortSignal.timeout(timeoutMs) }),
    };
    try {
      return {
        ok: true,
        response: await this.options.fetch(`${this.options.origin}${API_V1}${path}`, init),
      };
    } catch {
      return { ok: false, reason: 'unreachable' };
    }
  }

  /** Sleeps for the response's `Retry-After`, or says it is too long to wait. */
  private waitToRetry(response: HttpResponse): Promise<boolean> {
    const delay = retryAfterMs(response.headers.get('retry-after'));
    if (delay > MAX_RETRY_AFTER_MS) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => this.options.clock.setTimeout(() => resolve(true), delay));
  }
}

/** `Retry-After` in seconds (joining spec §3); HTTP dates are not sent by PartyCast. */
export function retryAfterMs(header: string | null): number {
  const seconds = header?.trim() ?? '';
  return /^\d{1,6}$/.test(seconds) ? Number(seconds) * 1000 : DEFAULT_RETRY_AFTER_MS;
}

async function decode<T>(response: HttpResponse): Promise<RestResult<T>> {
  const { status } = response;
  // A proxy's own error page (HTML) says the server behind it is down; PartyCast's own
  // 503 `busy` still comes as its error code.
  const unanswered = isGatewayFailure(status) ? 'server_down' : 'unexpected';
  let body: unknown = null;
  try {
    const text = await response.text();
    body = text === '' ? null : JSON.parse(text);
  } catch {
    return { ok: false, reason: unanswered };
  }
  if (status >= 200 && status < 300) {
    // Server data is shown as text by React and never executed; the types are the contract.
    return { ok: true, value: body as T };
  }
  return { ok: false, reason: decodeErrorCode(body) ?? unanswered };
}
