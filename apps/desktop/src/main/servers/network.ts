// The network as the sign-in client sees it: JSON requests to one server origin.

/** A server's answer. `body` is the parsed JSON, or `undefined` if it was not JSON. */
export interface JsonResponse {
  readonly status: number;
  readonly body: unknown;
}

/**
 * JSON over HTTP. Methods reject only when no response arrives (DNS, connection, TLS,
 * timeout); every HTTP status resolves. Redirects are returned, never followed
 * (identity spec §7).
 */
export interface ServerNetwork {
  get(url: string): Promise<JsonResponse>;
  post(url: string, body: unknown): Promise<JsonResponse>;
  /** `DELETE` with a session token, such as leaving a server (`DELETE /api/v1/me`). */
  delete(url: string, token: string): Promise<JsonResponse>;
}

export interface FetchOptions {
  /** Time allowed for each request, body included. */
  readonly timeoutMs: number;
  /** Larger bodies are discarded and read as not JSON. */
  readonly maxBodyBytes: number;
}

export const DEFAULT_FETCH_OPTIONS: FetchOptions = { timeoutMs: 10_000, maxBodyBytes: 64 * 1024 };

/** The production adapter: Node.js `fetch` in the main process. */
export function fetchNetwork(options: FetchOptions = DEFAULT_FETCH_OPTIONS): ServerNetwork {
  const send = async (url: string, init: RequestInit): Promise<JsonResponse> => {
    const response = await fetch(url, {
      ...init,
      redirect: 'manual',
      credentials: 'omit',
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    const text = await readText(response, options.maxBodyBytes);
    return { status: response.status, body: text === undefined ? undefined : parseJson(text) };
  };
  return {
    get: (url) => send(url, { headers: { accept: 'application/json' } }),
    post: (url, body) =>
      send(url, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    delete: (url, token) =>
      send(url, {
        method: 'DELETE',
        headers: { accept: 'application/json', authorization: `Bearer ${token}` },
      }),
  };
}

/** The body as text, or `undefined` once it exceeds `limit` bytes. */
async function readText(response: Response, limit: number): Promise<string | undefined> {
  if (!response.body) {
    return '';
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    size += next.value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(next.value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
