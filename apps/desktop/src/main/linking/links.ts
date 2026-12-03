// Pairing links handed to the app by the operating system (`partycast://<host>/link/
// <slot>#<fingerprint>`, identity §15.1), held until the renderer takes one, as
// invitation links are (`servers/invitation-inbox.ts`). Unlike an invitation, a pairing
// link the operating system delivered earns no trust: any web page can open one, so the
// main process asks before joining its pairing, as it does for a typed code.

import { formatPairingLink, parsePairingInvite } from '@partycast/identity';

import { APP_LINK_SCHEME } from '../servers/invitation';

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

  /** `notify` tells the renderer, if there is one, that a pairing link is waiting. */
  constructor(private readonly notify: () => void) {}

  /** Keeps the last pairing link among `args` (a command line or an `open-url` URL). */
  offer(args: readonly string[]): void {
    const link = findPairingLink(args);
    if (!link) {
      return;
    }
    this.#pending = link;
    this.notify();
  }

  /** The waiting link, once; `null` when there is none. */
  take(): string | null {
    const link = this.#pending;
    this.#pending = null;
    return link;
  }
}
