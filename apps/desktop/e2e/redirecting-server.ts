// A test server whose joined origin redirects the renderer to another origin: it
// answers `/redirect?to=<url>` with a 302 that any origin may read (CORS), so only the
// network allowlist can stop the follow-up.

import { startTestServer } from './test-server';

export interface RedirectingServer {
  readonly origin: string;
  readonly link: string;
  close(): Promise<void>;
}

export async function startRedirectingServer(): Promise<RedirectingServer> {
  const server = await startTestServer({
    name: 'Redirecting test server',
    member: { id: 1, nickname: 'Ana', role: 'member', joinedAt: 0 },
    routes: {
      '/redirect': (url, _request, response) => {
        const location = url.searchParams.get('to') ?? '/';
        response.writeHead(302, { location, 'access-control-allow-origin': '*' });
        response.end();
      },
    },
  });
  return { origin: server.origin, link: server.link('redirect'), close: () => server.close() };
}
