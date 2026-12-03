// Pairing links handed to the app by the operating system (`partycast://<host>/link/
// <slot>#<fingerprint>`, identity §15.1), held until the renderer takes one, as
// invitation links are (`servers/invitation-inbox.ts`). The inbox remembers which links
// came from the operating system: opening one is the person's own act, so joining its
// pairing needs no further question; the digits are still compared on both devices.

import { formatPairingLink, parsePairingInvite } from '@partycast/identity';

import { APP_LINK_SCHEME } from '../servers/invitation';

const REMEMBERED_LINKS = 16;

/** The canonical pairing app link among `args`, the last that parses; `undefined` if none. */
export function findPairingLink(args: readonly string[]): string | undefined {
  return args
    .filter((arg) => arg.toLowerCase().startsWith(`${APP_LINK_SCHEME}:`))
    .map((arg) => {
      const invite = parsePairingInvite(arg);
      return invite?.fingerprint ? formatPairingLink(invite, invite.fingerprint) : undefined;
    })
    .findLast((link) => link !== undefined);
}

export class PairingLinks {
  #pending: string | null = null;
  readonly #opened: string[] = [];

  /** `notify` tells the renderer, if there is one, that a pairing link is waiting. */
  constructor(private readonly notify: () => void) {}

  /** Keeps the last pairing link among `args` (a command line or an `open-url` URL). */
  offer(args: readonly string[]): void {
    const link = findPairingLink(args);
    if (!link) {
      return;
    }
    this.#pending = link;
    this.#opened.push(link);
    this.#opened.splice(0, this.#opened.length - REMEMBERED_LINKS);
    this.notify();
  }

  /** The waiting link, once; `null` when there is none. */
  take(): string | null {
    const link = this.#pending;
    this.#pending = null;
    return link;
  }

  /** Whether the operating system delivered `link`. */
  wasOpened(link: string): boolean {
    return this.#opened.includes(link);
  }
}
