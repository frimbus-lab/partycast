// The secure window's policy (ADR 0033 extending ADR 0008) as pure functions, so it can be
// tested without Electron: its own origin, the only files it is served, the only requests
// it may make (none to the network), and a content security policy that allows no
// connection at all.

import { originOf, rendererFile } from '../policy';

/** The secure window's origin, in a session partition of its own. */
export const PHRASE_ORIGIN = 'app://phrase';
export const PHRASE_PAGE = `${PHRASE_ORIGIN}/phrase.html`;
/** The in-memory partition: nothing it holds is written to the profile. */
export const PHRASE_PARTITION = 'partycast-phrase';

export const PHRASE_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** The built file `requestUrl` names: the page and the bundled assets, nothing else. */
export function phraseFile(root: string, requestUrl: string) {
  const { pathname } = new URL(requestUrl);
  const allowed = pathname === '/phrase.html' || pathname.startsWith('/assets/');
  return allowed ? rendererFile(root, requestUrl, PHRASE_ORIGIN) : undefined;
}

/**
 * Whether the secure window may make a request: to its own origin only, and, in a
 * development build, to the dev server it is loaded from, and the developer tools.
 */
export function isPhraseRequestAllowed(url: string, devServer: string | undefined): boolean {
  const origin = originOf(url);
  if (origin === PHRASE_ORIGIN) {
    return true;
  }
  if (devServer === undefined) {
    return false;
  }
  const dev = originOf(devServer);
  return origin === dev || origin === dev.replace(/^http/, 'ws') || url.startsWith('devtools:');
}
