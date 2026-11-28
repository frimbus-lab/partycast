// Invitation links (docs/spec/joining.md §1): the web link `<origin>/i/<code>#<fingerprint>`
// and the app link `partycast://<host>[:port]/i/<code>#<fingerprint>`.

import { isFingerprint, isOrigin } from '@partycast/identity';

/** The parts of an invitation link. */
export interface Invitation {
  /** Canonical server origin; every request goes here. */
  readonly origin: string;
  /** Invitation code, as written in the link. */
  readonly code: string;
  /** Server fingerprint to pin before signing in. */
  readonly fingerprint: string;
}

/** Scheme of app links, registered with the operating system. */
export const APP_LINK_SCHEME = 'partycast';

/** Longer input is refused before parsing; real links are under 200 characters. */
export const MAX_LINK_LENGTH = 2048;
const CODE_PATH = /^\/i\/([A-Za-z0-9]{1,64})$/;
/**
 * Links are visible ASCII (servers write hosts in punycode), with no query or user
 * information. Checking the text first matters: a WHATWG parser silently drops tabs and
 * newlines, trims spaces, and hides an empty query (`?`) or user information (`:@`).
 */
const VISIBLE_ASCII = /^[!-~]*$/;
const QUERY_OR_USER = /[?@]/;

/** The invitation in `link`, either form, or `undefined` if any part is malformed. */
export function parseInvitation(link: string): Invitation | undefined {
  const plain = VISIBLE_ASCII.test(link) && !QUERY_OR_USER.test(link);
  const url = plain && link.length <= MAX_LINK_LENGTH ? parseUrl(link) : undefined;
  if (!url) {
    return undefined;
  }
  const origin = url.protocol === `${APP_LINK_SCHEME}:` ? appLinkOrigin(url) : webLinkOrigin(url);
  const code = CODE_PATH.exec(url.pathname)?.[1];
  const fingerprint = url.hash.slice(1);
  if (origin === undefined || code === undefined || !isOrigin(origin)) {
    return undefined;
  }
  return isFingerprint(fingerprint) ? { origin, code, fingerprint } : undefined;
}

/** The web link for `invitation`, the form the renderer and the spec use. */
export function formatInvitation({ origin, code, fingerprint }: Invitation): string {
  return `${origin}/i/${code}#${fingerprint}`;
}

/**
 * Whether `link` is exactly the web invitation link `<origin>/i/<code>#<fingerprint>` of
 * `server`, as this device pinned it, with a code of 1 to 64 ASCII letters and digits.
 */
export function isPinnedInvitationLink(
  server: { readonly origin: string; readonly fingerprint: string },
  link: string,
): boolean {
  const invitation = parseInvitation(link);
  return (
    invitation !== undefined &&
    invitation.origin === server.origin &&
    invitation.fingerprint === server.fingerprint &&
    formatInvitation(invitation) === link
  );
}

/** Whether a command line names an app link at all, well-formed or not. */
export function carriesAppLink(args: readonly string[]): boolean {
  return args.some((arg) => arg.toLowerCase().startsWith(`${APP_LINK_SCHEME}:`));
}

/**
 * The last app link in `args` (a process's command line) that parses. Only app links
 * count: the operating system hands the app those, and nothing else is a link to open.
 */
export function findAppLink(args: readonly string[]): Invitation | undefined {
  return args
    .filter((arg) => arg.toLowerCase().startsWith(`${APP_LINK_SCHEME}:`))
    .map(parseInvitation)
    .findLast((invitation) => invitation !== undefined);
}

function webLinkOrigin(url: URL): string | undefined {
  return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : undefined;
}

/** `https://` for the link's host, or `http://` for a loopback host (identity spec §2). */
function appLinkOrigin(url: URL): string | undefined {
  if (url.host === '') {
    return undefined;
  }
  const secure = parseUrl(`https://${url.host}`);
  if (!secure || !isLoopbackHost(secure.hostname)) {
    return secure?.origin;
  }
  return parseUrl(`http://${url.host}`)?.origin;
}

/** `localhost`, `[::1]` or an IPv4 address in 127.0.0.0/8, as a WHATWG parser writes them. */
export function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '[::1]' || /^127(\.\d{1,3}){3}$/.test(hostname);
}

function parseUrl(text: string): URL | undefined {
  return URL.parse(text) ?? undefined;
}
