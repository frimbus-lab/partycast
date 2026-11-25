import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

import { app, protocol, type Session } from 'electron';

/** Origin the packaged renderer is served from. See ADR 0008. */
export const APP_ORIGIN = 'app://renderer';

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** Types for the files Vite emits; anything else is not served. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

/** Schemes that never leave the machine. */
const LOCAL_SCHEMES = new Set(['app:', 'data:', 'blob:', 'devtools:']);

/**
 * `scheme://host[:port]` of `url`. Unlike `URL.origin`, this also works for custom
 * schemes such as `app:`, whose WHATWG origin is the opaque value `"null"`.
 */
export function originOf(url: string): string {
  const { protocol, host } = new URL(url);
  return `${protocol}//${host}`;
}

/** Must run before the `ready` event. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/** Serves the built renderer from `rendererDir` on `app://renderer/`, refusing path traversal. */
export function serveRenderer(rendererDir: string): void {
  const root = resolve(rendererDir);
  protocol.handle('app', async (request) => {
    const { pathname } = new URL(request.url);
    const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname);
    const file = resolve(root, `.${sep}${relative}`);
    const contentType = CONTENT_TYPES[extname(file)];
    if (originOf(request.url) !== APP_ORIGIN || !file.startsWith(root + sep) || !contentType) {
      return notFound();
    }
    try {
      const body = await readFile(file);
      return new Response(body, {
        headers: {
          'Content-Type': contentType,
          'Content-Security-Policy': CONTENT_SECURITY_POLICY,
        },
      });
    } catch {
      return notFound();
    }
  });
}

function notFound(): Response {
  return new Response('Not found', { status: 404 });
}

/** Permissions the app's own pages may use; every other permission is denied. */
const APP_PERMISSIONS = new Set(['display-capture']);

/**
 * Denies every permission except `APP_PERMISSIONS` for `appOrigin`, and every network
 * request outside `allowedOrigins`. Joined servers are added to the allowlist as the
 * client learns them.
 */
export function hardenSession(
  session: Session,
  appOrigin: string,
  allowedOrigins: readonly string[],
): void {
  const granted = (permission: string, url: string | undefined) =>
    APP_PERMISSIONS.has(permission) && url !== undefined && originOf(url) === appOrigin;
  session.setPermissionRequestHandler((_contents, permission, callback, details) =>
    callback(granted(permission, details.requestingUrl)),
  );
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    granted(permission, requestingOrigin),
  );
  session.webRequest.onBeforeRequest((details, callback) => {
    const { protocol: scheme } = new URL(details.url);
    const allowed = LOCAL_SCHEMES.has(scheme) || allowedOrigins.includes(originOf(details.url));
    callback({ cancel: !allowed });
  });
}

/** No navigation, pop-ups or embedded webviews in any window. */
export function hardenWebContents(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
}
