// The security policy of ADR 0008 as pure functions, so it can be tested without
// Electron. `security.ts` applies it to Electron's session and protocol APIs.

import { extname, resolve, sep } from 'node:path';

/** Origin the packaged renderer is served from. See ADR 0008. */
export const APP_ORIGIN = 'app://renderer';

export const CONTENT_SECURITY_POLICY = [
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

/** Permissions the app's own pages may use; every other permission is denied. */
const APP_PERMISSIONS = new Set(['display-capture']);

/**
 * `scheme://host[:port]` of `url`. Unlike `URL.origin`, this also works for custom
 * schemes such as `app:`, whose WHATWG origin is the opaque value `"null"`.
 */
export function originOf(url: string): string {
  const { protocol, host } = new URL(url);
  return `${protocol}//${host}`;
}

/**
 * The built renderer file that `requestUrl` names inside `root` (an absolute path),
 * with its content type, or `undefined` for other origins, path traversal and file
 * types the renderer never uses.
 */
export function rendererFile(
  root: string,
  requestUrl: string,
): { file: string; contentType: string } | undefined {
  const { pathname } = new URL(requestUrl);
  const relative = pathname === '/' ? 'index.html' : decodePath(pathname);
  if (relative === undefined) {
    return undefined;
  }
  const file = resolve(root, `.${sep}${relative}`);
  const contentType = CONTENT_TYPES[extname(file)];
  if (originOf(requestUrl) !== APP_ORIGIN || !file.startsWith(root + sep) || !contentType) {
    return undefined;
  }
  return { file, contentType };
}

/** `pathname` percent-decoded, or `undefined` if its encoding is malformed. */
function decodePath(pathname: string): string | undefined {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
}

/** Whether a page at `url` may use `permission`: only `APP_PERMISSIONS`, only for `appOrigin`. */
export function isPermissionGranted(
  permission: string,
  url: string | undefined,
  appOrigin: string,
): boolean {
  return APP_PERMISSIONS.has(permission) && url !== undefined && originOf(url) === appOrigin;
}

/** Whether a network request to `url` may proceed: local schemes and allowlisted origins only. */
export function isRequestAllowed(url: string, allowedOrigins: readonly string[]): boolean {
  const { protocol: scheme } = new URL(url);
  return LOCAL_SCHEMES.has(scheme) || allowedOrigins.includes(originOf(url));
}
