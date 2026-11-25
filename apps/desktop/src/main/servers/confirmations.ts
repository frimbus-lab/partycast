// Questions only the user can answer, asked by the main process in native dialogs that
// the renderer cannot draw or dismiss (ADR 0008). `dialogs.ts` is the Electron adapter.

import type { ServerSummary } from '../../shared/servers';

/** What the user is asked to trust before joining with a link the renderer supplied. */
export interface JoinRequestDetails {
  readonly name: string;
  readonly origin: string;
  readonly fingerprint: string;
}

export interface Confirmations {
  /** Whether the user wants to join this community. */
  join(details: JoinRequestDetails): Promise<boolean>;
  /** Whether the user wants to forget this server and its pinned fingerprint. */
  forget(server: ServerSummary): Promise<boolean>;
}
