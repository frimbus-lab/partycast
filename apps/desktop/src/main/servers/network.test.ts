import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { fetchNetwork } from './network';

let server: Server | undefined;

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise((resolve) => server?.close(resolve) ?? resolve(undefined));
  server = undefined;
});

/** A real HTTP server on a free loopback port, answering with `listener`. */
async function serve(listener: RequestListener): Promise<string> {
  server = createServer(listener);
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

// Long enough that a slow machine's first request never runs into it: only the test of
// the time limit itself, below, depends on a limit.
const network = fetchNetwork({ timeoutMs: 30_000, maxBodyBytes: 1_024 });

describe('fetchNetwork', () => {
  it('sends JSON and parses JSON responses of any status', async () => {
    const origin = await serve((request, response) => {
      let body = '';
      request.on('data', (chunk) => {
        body += chunk;
      });
      request.on('end', () => {
        response.writeHead(request.method === 'POST' ? 403 : 200, {
          'content-type': 'application/json',
        });
        response.end(
          JSON.stringify({ method: request.method, type: request.headers['content-type'], body }),
        );
      });
    });
    expect(await network.get(`${origin}/a`)).toEqual({
      status: 200,
      body: { method: 'GET', body: '' },
    });
    expect(await network.post(`${origin}/a`, { clientNonce: 'x' })).toEqual({
      status: 403,
      body: { method: 'POST', type: 'application/json', body: '{"clientNonce":"x"}' },
    });
  });

  it('sends requests on a session with their token, proof and body', async () => {
    const origin = await serve((request, response) => {
      let body = '';
      request.on('data', (chunk) => {
        body += chunk;
      });
      request.on('end', () => {
        const { authorization, 'partycast-proof': proof, 'content-type': type } = request.headers;
        response.end(JSON.stringify({ method: request.method, authorization, proof, type, body }));
      });
    });
    const url = `${origin}/api/v1/me/devices/3`;
    const patch = { url, token: 't', body: { label: 'Laptop' }, proof: 'n s' };
    expect(await network.send({ method: 'PATCH', ...patch })).toEqual({
      status: 200,
      body: {
        method: 'PATCH',
        authorization: 'Bearer t',
        proof: 'n s',
        type: 'application/json',
        body: '{"label":"Laptop"}',
      },
    });
    expect(await network.send({ method: 'GET', url, token: 'u' })).toEqual({
      status: 200,
      body: { method: 'GET', authorization: 'Bearer u', body: '' },
    });
  });

  it('returns redirects without following them', async () => {
    const origin = await serve((_request, response) => {
      response.writeHead(302, { location: 'https://elsewhere.example/' });
      response.end();
    });
    expect(await network.get(`${origin}/.well-known/partycast`)).toEqual({
      status: 302,
      body: undefined,
    });
  });

  it('reads bodies that are not JSON, or too large, as undefined', async () => {
    const origin = await serve((request, response) => {
      response.end(request.url === '/large' ? `"${'a'.repeat(4_096)}"` : '<html></html>');
    });
    expect(await network.get(`${origin}/html`)).toEqual({ status: 200, body: undefined });
    expect(await network.get(`${origin}/large`)).toEqual({ status: 200, body: undefined });
  });

  it('rejects when the server does not answer in time', async () => {
    const origin = await serve(() => {
      // Never answers.
    });
    const impatient = fetchNetwork({ timeoutMs: 50, maxBodyBytes: 1_024 });
    await expect(impatient.get(origin)).rejects.toThrow();
  });

  it('rejects when nothing listens', async () => {
    const origin = await serve(() => undefined);
    await new Promise((resolve) => server?.close(resolve));
    server = undefined;
    await expect(network.get(origin)).rejects.toThrow();
  });
});
