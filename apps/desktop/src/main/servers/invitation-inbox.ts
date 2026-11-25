// Invitation links handed to the app by the operating system, held until the renderer
// takes them. The app may receive a link before its window exists, so the latest one
// waits here; the renderer takes it at startup and whenever it is notified. The inbox
// also remembers which links came from the operating system: opening one is the user's
// own act, so joining with it needs no further confirmation (ADR 0008).

import { findAppLink, formatInvitation } from './invitation';

/** Links remembered as opened by the user; older ones need a confirmation again. */
const REMEMBERED_LINKS = 16;

export class InvitationInbox {
  private pending: string | null = null;
  private readonly opened: string[] = [];

  /** `notify` tells the renderer, if there is one, that an invitation is waiting. */
  constructor(private readonly notify: () => void) {}

  /** Keeps the last app link among `args` (a command line or an `open-url` URL). */
  offer(args: readonly string[]): void {
    const invitation = findAppLink(args);
    if (!invitation) {
      return;
    }
    this.pending = formatInvitation(invitation);
    this.opened.push(this.pending);
    this.opened.splice(0, this.opened.length - REMEMBERED_LINKS);
    this.notify();
  }

  /** The waiting invitation as a web link, once; `null` when there is none. */
  take(): string | null {
    const link = this.pending;
    this.pending = null;
    return link;
  }

  /** Whether the operating system delivered `link` (a web link, as `take` returns it). */
  wasOpened(link: string): boolean {
    return this.opened.includes(link);
  }
}
