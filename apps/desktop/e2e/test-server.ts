// A minimal PartyCast server for end-to-end cases the real server cannot produce. It
// implements discovery and sign-in with the real identity code, so the app joins it
// for real (and the main process allowlists it); each test server adds its own routes.

import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  type AuthContext,
  fingerprint,
  publicKeyString,
  signingKeyFromSeed,
  signServerProof,
  verifyMemberAuth,
} from '@partycast/identity';

export type Route = (
  url: URL,
  request: IncomingMessage,
  response: ServerResponse,
) => Promise<void> | void;

export interface TestServerOptions {
  readonly name: string;
  /** The member every session signs in as. */
  readonly member: {
    readonly id: number;
    readonly nickname: string;
    readonly role: string;
    readonly joinedAt: number;
  };
  /** Extra routes by path; discovery and sign-in are built in. */
  readonly routes?: Readonly<Record<string, Route>>;
  /** Routes for paths with parameters, tried when no exact path matches. */
  readonly match?: (url: URL, method: string) => Route | undefined;
  /** Listens on this port, e.g. to come back on the same origin with a new key. */
  readonly port?: number;
  /** The server key's 32-byte seed; random by default. A fixed one fixes the fingerprint. */
  readonly seed?: Uint8Array;
  /** The identity features discovery announces, such as `recoveryLinks`; none by default. */
  readonly features?: readonly string[];
  /** The ways to join discovery announces; `invite` only by default. */
  readonly access?: readonly string[];
}

export interface TestServer {
  readonly origin: string;
  readonly fingerprint: string;
  readonly http: Server;
  /** An invitation link to this server; `code` defaults to `fixture`. */
  link(code?: string): string;
  /**
   * Answers every request, WebSocket upgrades included, as a reverse proxy does when the
   * server behind it is down: 502 with an HTML page and no CORS headers.
   */
  setDown(down: boolean): void;
  readonly isDown: () => boolean;
  close(): Promise<void>;
}

/** What Cloudflare answers when it cannot reach the origin, give or take the markup. */
export const PROXY_DOWN_PAGE = '<!DOCTYPE html><title>502 Bad Gateway</title><h1>Bad gateway</h1>';

interface Identity {
  readonly privateKey: ReturnType<typeof signingKeyFromSeed>;
  readonly key: string;
  readonly fingerprint: string;
  origin: string;
}

export async function startTestServer(options: TestServerOptions): Promise<TestServer> {
  const privateKey = signingKeyFromSeed(options.seed ?? randomBytes(32));
  const key = publicKeyString(privateKey);
  const identity: Identity = { privateKey, key, fingerprint: fingerprint(key), origin: '' };
  const routes = { ...signInRoutes(identity, options), ...options.routes };
  let down = false;
  const http = createServer((request, response) => {
    if (down) {
      response.writeHead(502, { 'content-type': 'text/html' });
      response.end(PROXY_DOWN_PAGE);
      return;
    }
    const url = new URL(request.url ?? '/', identity.origin);
    const method = request.method ?? 'GET';
    const route =
      method === 'OPTIONS'
        ? preflight
        : (routes[url.pathname] ?? options.match?.(url, method) ?? notFound);
    Promise.resolve(route(url, request, response)).catch(() => reply(response, 500, {}));
  });
  await new Promise<void>((resolve) => http.listen(options.port ?? 0, '127.0.0.1', resolve));
  identity.origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  return {
    origin: identity.origin,
    fingerprint: identity.fingerprint,
    http,
    link: (code = 'fixture') => `${identity.origin}/i/${code}#${identity.fingerprint}`,
    setDown: (value) => {
      down = value;
    },
    isDown: () => down,
    close: () =>
      new Promise((resolve) => {
        http.closeAllConnections();
        http.close(() => resolve());
      }),
  };
}

function signInRoutes(identity: Identity, options: TestServerOptions): Record<string, Route> {
  const challenges = new Map<string, AuthContext>();
  return {
    '/.well-known/partycast': (_url, _request, response) => {
      const { key, fingerprint } = identity;
      const server = { name: options.name, key, fingerprint, softwareVersion: '0' };
      const features = { features: options.features ?? [] };
      const access = options.access ?? ['invite'];
      reply(response, 200, { protocol: { min: 1, max: 1 }, server, access, identity: features });
    },
    '/api/v1/auth/challenge': challengeRoute(identity, challenges),
    '/api/v1/auth/session': sessionRoute(challenges, options.member),
  };
}

/** Signs a proof over a fresh server nonce, as identity spec §7 requires. */
function challengeRoute(identity: Identity, challenges: Map<string, AuthContext>): Route {
  return async (_url, request, response) => {
    const { clientNonce } = JSON.parse(await body(request)) as { clientNonce: string };
    const serverNonce = randomBytes(32).toString('base64url');
    const issuedAt = Math.floor(Date.now() / 1000);
    const { origin, fingerprint: server, privateKey } = identity;
    const context = { origin, server, serverNonce, clientNonce, issuedAt };
    challenges.set(serverNonce, context);
    reply(response, 200, { serverNonce, issuedAt, proof: signServerProof(privateKey, context) });
  };
}

/** Checks the member's signature and opens a session for `member`. */
function sessionRoute(
  challenges: Map<string, AuthContext>,
  member: TestServerOptions['member'],
): Route {
  return async (_url, request, response) => {
    const fields = JSON.parse(await body(request)) as Record<string, string>;
    const context = challenges.get(fields.serverNonce ?? '');
    if (
      context === undefined ||
      !verifyMemberAuth(fields.key ?? '', context, fields.signature ?? '')
    ) {
      reply(response, 401, { error: 'authentication_failed', message: '' });
      return;
    }
    reply(response, 200, { token: randomBytes(16).toString('hex'), expiresAt: 2 ** 40, member });
  };
}

/** Allows the app's cross-origin API calls, as partycast-server does (joining spec §2). */
const preflight: Route = (_url, _request, response) => {
  response.writeHead(204, {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
  });
  response.end();
};

const notFound: Route = (_url, _request, response) =>
  reply(response, 404, { error: 'not_found', message: '' });

export function body(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = '';
    request.on('data', (chunk) => {
      text += chunk;
    });
    request.on('end', () => resolve(text));
    request.on('error', reject);
  });
}

export function replyEmpty(response: ServerResponse): void {
  response.writeHead(204, { 'access-control-allow-origin': '*' });
  response.end();
}

export function reply(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
  });
  response.end(JSON.stringify(value));
}
