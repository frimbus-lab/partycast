// HTTP client for one server's API (docs/spec/chat.md), typed from @partycast/protocol.
// It sends the bearer token, signs in once more on 401, and waits out `Retry-After` on
// 429 a few times before giving up. Failures are values, as over the bridge: no answer
// (or none in time) is `unreachable`, and a proxy's page saying the server behind it is
// down is `server_down`.

import { API_V1 } from '@partycast/protocol';

import { decodeErrorCode, isGatewayFailure } from '../../shared/error-code';
import type { ServerFailure } from '../../shared/servers';
import type { Clock, HttpFetch, HttpResponse, UploadPort } from './ports';
import type { SessionKeeper, TokenResult } from './session';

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
  /** Sends files with progress; `fetch` without it. */
  readonly upload?: UploadPort;
}

export interface RequestOptions {
  /** Gives up after this long, as `unreachable`; a request may otherwise wait forever. */
  readonly timeoutMs?: number;
}

interface Call extends RequestOptions {
  readonly method: string;
  readonly path: string;
  /** Sent as JSON, unless it is a `Blob`, which is sent as it is. */
  readonly body: unknown;
  /** Cancels the request; it then fails as `unreachable`. */
  readonly signal?: AbortSignal;
  /** Hears the bytes of the body sent so far. */
  readonly onProgress?: (sent: number) => void;
}

/** How a file upload goes: its progress, and how to cancel it. */
export interface FileUpload {
  readonly onProgress: (sent: number) => void;
  readonly signal: AbortSignal;
}

/** Reads a successful response; failures are decoded the same for every call. */
type Decoder<T> = (response: HttpResponse) => Promise<RestResult<T>>;

type Attempt =
  | { readonly ok: true; readonly response: HttpResponse }
  | ({ readonly ok: false } & ServerFailure);

export class RestClient {
  constructor(private readonly options: RestOptions) {}

  get<T>(path: string): Promise<RestResult<T>> {
    return this.request<T>('GET', path);
  }

  request<T>(
    method: string,
    path: string,
    body?: unknown,
    options: RequestOptions = {},
  ): Promise<RestResult<T>> {
    return this.call({ method, path, body, ...options }, decode<T>);
  }

  /** Sends raw bytes, such as a picture for `POST /avatars`. */
  upload<T>(path: string, bytes: Blob, options: RequestOptions = {}): Promise<RestResult<T>> {
    return this.call({ method: 'POST', path, body: bytes, ...options }, decode<T>);
  }

  /**
   * Sends a file as the raw body, such as an attachment, reporting progress and
   * cancelled by `upload.signal`. No deadline: a large file takes its time.
   */
  sendFile<T>(path: string, file: Blob, upload: FileUpload): Promise<RestResult<T>> {
    const call = { method: 'POST', path, body: file, ...upload };
    return this.call(call, decode<T>);
  }

  /** A session token for this server, for a request the main process makes for us. */
  token(): Promise<TokenResult> {
    return this.options.session.token();
  }

  /**
   * Reads a binary resource, such as a picture, of at most `maxBytes`, within
   * `timeoutMs`. A larger one is refused as soon as it is known to be larger.
   */
  getBlob(path: string, maxBytes: number, timeoutMs: number): Promise<RestResult<Blob>> {
    return this.call({ method: 'GET', path, body: undefined, timeoutMs }, (response) =>
      decodeBlob(response, maxBytes),
    );
  }

  private async call<T>(call: Call, decoder: Decoder<T>): Promise<RestResult<T>> {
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
        return decoder(response);
      }
    }
  }

  private async send(call: Call, token: string): Promise<Attempt> {
    const { method, path, body, timeoutMs, onProgress } = call;
    const headers: Record<string, string> = { authorization: `Bearer ${token}` };
    const binary = body instanceof Blob;
    if (body !== undefined) {
      headers['content-type'] = binary
        ? body.type || 'application/octet-stream'
        : 'application/json';
    }
    const signal =
      call.signal ?? (timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs));
    const init = {
      method,
      headers,
      ...(body === undefined ? {} : { body: binary ? body : JSON.stringify(body) }),
      ...(signal === undefined ? {} : { signal }),
    };
    const url = `${this.options.origin}${API_V1}${path}`;
    const { upload } = this.options;
    try {
      return {
        ok: true,
        response:
          upload && onProgress
            ? await upload(url, { ...init, onProgress })
            : await this.options.fetch(url, init),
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

/** A successful binary response within `maxBytes`, or the failure the body says. */
async function decodeBlob(response: HttpResponse, maxBytes: number): Promise<RestResult<Blob>> {
  if (response.status < 200 || response.status >= 300) {
    return decode<Blob>(response).then((result) =>
      result.ok ? { ok: false, reason: 'unexpected' } : result,
    );
  }
  const declared = Number(response.headers.get('content-length') ?? Number.NaN);
  if (declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return { ok: false, reason: 'unexpected' };
  }
  try {
    const blob = await readBlob(response, maxBytes);
    return blob ? { ok: true, value: blob } : { ok: false, reason: 'unexpected' };
  } catch {
    return { ok: false, reason: 'unreachable' };
  }
}

/** The body, or `undefined` as soon as it is longer than `maxBytes`. */
async function readBlob(response: HttpResponse, maxBytes: number): Promise<Blob | undefined> {
  const type = response.headers.get('content-type') ?? '';
  if (!response.body) {
    const blob = await response.blob?.();
    return blob && blob.size <= maxBytes ? blob : undefined;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    size += read.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(read.value);
  }
  return new Blob(chunks as BlobPart[], { type });
}
