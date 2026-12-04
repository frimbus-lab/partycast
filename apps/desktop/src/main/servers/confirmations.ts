// Questions only the user can answer, asked by the main process in native dialogs that
// the renderer cannot draw or dismiss (ADR 0008). `dialogs.ts` is the Electron adapter.

import type { ServerSummary } from '../../shared/servers';
import type { ReachConfirmation } from './reach';

/** What the user is asked to trust before joining with a link the renderer supplied. */
export interface JoinRequestDetails {
  readonly name: string;
  readonly origin: string;
  readonly fingerprint: string;
  /**
   * This device forgot another fingerprint for the origin since the app started: the
   * user is about to trust a new key for an address they knew, so they are always asked.
   */
  readonly repin: boolean;
}

/** What the user is asked before forgetting a server and its pinned fingerprint. */
export interface ForgetRequestDetails {
  readonly server: ServerSummary;
  /** The different fingerprint the server presented in an invitation, if one did. */
  readonly presented: string | null;
}

/** What the user is asked before leaving a server, which removes their membership there. */
export interface LeaveRequestDetails {
  readonly server: ServerSummary;
}

export interface Confirmations {
  /** Whether the user wants to join this community. */
  join(details: JoinRequestDetails): Promise<boolean>;
  /** Whether the user wants to forget this server and its pinned fingerprint. */
  forget(details: ForgetRequestDetails): Promise<boolean>;
  /** Whether the user wants to leave this community. */
  leave(details: LeaveRequestDetails): Promise<boolean>;
  /** Whether the user trusts the server they reached by its address (reach.ts). */
  reach(details: ReachConfirmation): Promise<boolean>;
}
