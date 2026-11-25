// A minimal PartyCast server for one end-to-end case the real server cannot produce: a
// joined origin that redirects the renderer to another origin. It implements discovery
// and sign-in with the real identity code, then answers `/redirect?to=<url>` with a 302
// that any origin may read (CORS), so only the network allowlist can stop the follow-up.

import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  type AuthContext,
  fingerprint,
  publicKeyString,
  signingKeyFromSeed,
  signServerProof,
  verifyMemberAuth,
} from '@partycast/identity';

export interface RedirectingServer {
  readonly origin: string;
  readonly link: string;
  close(): Promise<void>;
}

export async function startRedirectingServer(): Promise<RedirectingServer> {
  const privateKey = signingKeyFromSeed(randomBytes(32));
  const key = publicKeyString(privateKey);
  const identity = { privateKey, key, fingerprint: fingerprint(key), origin: '' };
  const challenges = new Map<string, AuthContext>();
  const server = createServer((request, response) => {
    route(identity, challenges, request, response).catch(() => reply(response, 500, {}));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  identity.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin: identity.origin,
    link: `${identity.origin}/i/redirect#${identity.fingerprint}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

interface Identity {
  readonly privateKey: ReturnType<typeof signingKeyFromSeed>;
  readonly key: string;
  readonly fingerprint: string;
  origin: string;
}

type Handler = (url: URL, request: IncomingMessage, response: ServerResponse) => Promise<void>;

function route(
  identity: Identity,
  challenges: Map<string, AuthContext>,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const routes: Record<string, Handler> = {
    '/redirect': async (url) => {
      const location = url.searchParams.get('to') ?? '/';
      response.writeHead(302, { location, 'access-control-allow-origin': '*' });
      response.end();
    },
    '/.well-known/partycast': async () => discovery(identity, response),
    '/api/v1/auth/challenge': async () => challenge(identity, challenges, request, response),
    '/api/v1/auth/session': async () => session(challenges, request, response),
  };
  const url = new URL(request.url ?? '/', identity.origin);
  const handler = routes[url.pathname];
  return handler ? handler(url, request, response) : Promise.resolve(notFound(response));
}

function discovery(identity: Identity, response: ServerResponse): void {
  const { key, fingerprint } = identity;
  const server = { name: 'Redirecting test server', key, fingerprint, softwareVersion: '0' };
  reply(response, 200, { protocol: { min: 1, max: 1 }, server, access: ['invite'] });
}

async function challenge(
  identity: Identity,
  challenges: Map<string, AuthContext>,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const { clientNonce } = JSON.parse(await body(request)) as { clientNonce: string };
  const serverNonce = randomBytes(32).toString('base64url');
  const issuedAt = Math.floor(Date.now() / 1000);
  const { origin, fingerprint: server } = identity;
  const context = { origin, server, serverNonce, clientNonce, issuedAt };
  challenges.set(serverNonce, context);
  const proof = signServerProof(identity.privateKey, context);
  reply(response, 200, { serverNonce, issuedAt, proof });
}

async function session(
  challenges: Map<string, AuthContext>,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const { key, serverNonce, signature } = JSON.parse(await body(request)) as Record<string, string>;
  const context = challenges.get(serverNonce ?? '');
  if (context === undefined || !verifyMemberAuth(key ?? '', context, signature ?? '')) {
    reply(response, 401, { error: 'authentication_failed', message: '' });
    return;
  }
  const member = { id: 1, nickname: 'Ana', role: 'member', joinedAt: 0 };
  reply(response, 200, { token: randomBytes(16).toString('hex'), expiresAt: 2 ** 40, member });
}

function notFound(response: ServerResponse): void {
  reply(response, 404, { error: 'not_found', message: '' });
}

function body(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = '';
    request.on('data', (chunk) => {
      text += chunk;
    });
    request.on('end', () => resolve(text));
    request.on('error', reject);
  });
}

function reply(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
  });
  response.end(JSON.stringify(value));
}
