// The security policy of ADR 0008 as pure functions, so it can be tested without
// Electron. `security.ts` applies it to Electron's session and protocol APIs.

import { extname, resolve, sep } from 'node:path';

import { FONT_ORIGIN, type FontFormat } from '../shared/fonts';

/** Origin the packaged renderer is served from. See ADR 0008. */
export const APP_ORIGIN = 'app://renderer';

/**
 * Where the renderer may open HTTP and WebSocket connections: any secure origin, and plain
 * `http`/`ws` only on loopback hosts, as identity spec §2 allows. CSP cannot name the
 * servers the user joins at runtime, so this is deliberately wide. The real gate is the
 * network allowlist in `security.ts`, which cancels every request to an origin the user
 * has not joined; the CSP only keeps plain-text connections off the network. (CSP has no
 * wildcard for IPv4 addresses, so of 127.0.0.0/8 only 127.0.0.1 is listed.)
 */
export const CONNECT_SOURCES = [
  "'self'",
  'https:',
  'wss:',
  ...['localhost', '127.0.0.1', '[::1]'].flatMap((host) => [`http://${host}:*`, `ws://${host}:*`]),
];

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  `connect-src ${CONNECT_SOURCES.join(' ')}`,
  // WebAssembly from the app's own bundle, for background blur's segmenter (ADR 0037):
  // compiling bytes already loaded, never `eval` or a string of script ('unsafe-eval').
  "script-src 'self' 'wasm-unsafe-eval'",
  // Bundled fonts, and fonts the person added, served from the profile; never the network.
  `font-src 'self' ${FONT_ORIGIN}`,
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
  // Background blur's WebAssembly runtime and its model (ADR 0037).
  '.wasm': 'application/wasm',
  '.tflite': 'application/octet-stream',
};

/** Schemes that never leave the machine. */
const LOCAL_SCHEMES = new Set(['app:', 'data:', 'blob:', 'devtools:']);

/**
 * Permissions the app's own pages may use; every other permission is denied, and screen
 * capture (`display-capture`) is granted only through the capture gate (capture/gate.ts).
 * `fullscreen` lets a stream watched in the voice view fill the screen (ADR 0018); the
 * page can only enter it in answer to the person's click, and Escape always leaves.
 */
const APP_PERMISSIONS = new Set(['display-capture', 'media', 'fullscreen']);

/**
 * What `media` may capture: the microphone and the camera, which the voice settings ask
 * for when the person opens them (ADR 0011), never at start.
 */
const MEDIA_TYPES = new Set(['audio', 'video']);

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
  origin: string = APP_ORIGIN,
): { file: string; contentType: string } | undefined {
  const { pathname } = new URL(requestUrl);
  const relative = pathname === '/' ? 'index.html' : decodePath(pathname);
  if (relative === undefined) {
    return undefined;
  }
  const file = resolve(root, `.${sep}${relative}`);
  const contentType = CONTENT_TYPES[extname(file)];
  if (originOf(requestUrl) !== origin || !file.startsWith(root + sep) || !contentType) {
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

/** A permission request or check, as the session handlers see it. */
export interface PermissionAsk {
  readonly permission: string;
  readonly url: string | undefined;
  readonly appOrigin: string;
  /** What `media` or `display-capture` would capture: `audio`, `video`. */
  readonly mediaTypes?: readonly string[];
  /** Whether the person chose a source to share, for these media. */
  readonly capture?: (mediaTypes: readonly string[]) => boolean;
}

/**
 * Whether a page at `url` may use `permission`: only `APP_PERMISSIONS`, only for
 * `appOrigin`, `media` only for the microphone and camera (`mediaTypes`),
 * `display-capture` only when `capture` says the person chose a source to share, and
 * `fullscreen`.
 */
export function isPermissionGranted(ask: PermissionAsk): boolean {
  const { permission, url, appOrigin, mediaTypes = [] } = ask;
  if (!APP_PERMISSIONS.has(permission) || url === undefined || originOf(url) !== appOrigin) {
    return false;
  }
  if (permission === 'display-capture') {
    return ask.capture?.(mediaTypes) ?? false;
  }
  if (permission === 'fullscreen') {
    return true;
  }
  // `media` names what it captures; a request that names nothing is not granted.
  return mediaTypes.length > 0 && mediaTypes.every((type) => MEDIA_TYPES.has(type));
}

/** Whether a network request to `url` may proceed: local schemes and allowlisted origins only. */
export function isRequestAllowed(url: string, allowedOrigins: ReadonlySet<string>): boolean {
  const { protocol: scheme } = new URL(url);
  return LOCAL_SCHEMES.has(scheme) || allowedOrigins.has(originOf(url));
}

const FONT_TYPES: Readonly<Record<FontFormat, string>> = {
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
};

/**
 * The custom font `requestUrl` names, as `app://fonts/<sha256>.<format>`, with its
 * content type; `undefined` for anything else. The font library decides if it exists.
 */
export function fontRequest(
  requestUrl: string,
): { id: string; format: FontFormat; contentType: string } | undefined {
  const url = new URL(requestUrl);
  const match = /^\/([0-9a-f]{64})\.(woff2|ttf|otf)$/.exec(url.pathname);
  if (originOf(requestUrl) !== FONT_ORIGIN || !match || url.search || url.hash) {
    return undefined;
  }
  const [, id = '', format] = match;
  return { id, format: format as FontFormat, contentType: FONT_TYPES[format as FontFormat] };
}
