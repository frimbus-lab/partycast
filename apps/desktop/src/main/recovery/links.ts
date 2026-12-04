// Recovery links (chat.md §12, identity §13), kept in the main process. The code in a
// link is a bearer secret that gives a membership back, so the renderer never holds it:
// a link the operating system delivers, or one pasted where invitations are, is kept
// here under a random handle, and the renderer works with the handle alone. Like a
// pairing link, a recovery link the operating system delivered earns no trust (any web
// page can open an app link), so redeeming one always asks in a native dialog first.

import { randomBytes } from 'node:crypto';

import { parseRecoveryLink, type RecoveryLink } from '@partycast/identity';

import { APP_LINK_SCHEME, MAX_LINK_LENGTH } from '../servers/invitation';

/** Links kept at once; an older one is dropped, and its screen says the link is gone. */
const KEPT_LINKS = 4;

/** The last recovery app link among `args` (a command line) that parses; `undefined` if none. */
export function findRecoveryAppLink(args: readonly string[]): RecoveryLink | undefined {
  return args
    .filter((arg) => arg.toLowerCase().startsWith(`${APP_LINK_SCHEME}:`))
    .map(parseLink)
    .findLast((link) => link !== undefined);
}

/** The recovery link `text` is, in either form, or `undefined`; nothing is normalized. */
function parseLink(text: string): RecoveryLink | undefined {
  return text.length <= MAX_LINK_LENGTH ? parseRecoveryLink(text) : undefined;
}

export class RecoveryLinks {
  readonly #links = new Map<string, RecoveryLink>();
  #pending: string | null = null;

  /**
   * `notify` tells the renderer, if there is one, that a link is waiting; `newHandle`
   * names each link kept.
   */
  constructor(
    private readonly notify: () => void,
    private readonly newHandle: () => string = () => randomBytes(16).toString('base64url'),
  ) {}

  /** Keeps the last recovery app link among `args` (a command line or an `open-url` URL). */
  offer(args: readonly string[]): void {
    const link = findRecoveryAppLink(args);
    if (!link) {
      return;
    }
    this.#pending = this.#keep(link);
    this.notify();
  }

  /** Keeps a pasted link and resolves its handle; `null` when `text` is not a recovery link. */
  open(text: string): string | null {
    const link = parseLink(text);
    return link ? this.#keep(link) : null;
  }

  /** The handle of the link the operating system delivered last, once; `null` if none. */
  take(): string | null {
    const handle = this.#pending;
    this.#pending = null;
    return handle;
  }

  get(handle: string): RecoveryLink | undefined {
    return this.#links.get(handle);
  }

  /** Forgets a link: redeemed, refused for good, or left by the person. */
  discard(handle: string): void {
    this.#links.delete(handle);
    if (this.#pending === handle) {
      this.#pending = null;
    }
  }

  #keep(link: RecoveryLink): string {
    const handle = this.newHandle();
    this.#links.set(handle, link);
    for (const oldest of this.#links.keys()) {
      if (this.#links.size <= KEPT_LINKS) {
        break;
      }
      this.discard(oldest);
    }
    return handle;
  }
}
