// Recovering a membership with an admin's recovery link (ADR 0034), as the renderer sees
// it. The main process keeps each link, whose code is a bearer secret, and hands the
// renderer an opaque handle; it checks the server against the link's fingerprint, asks
// in a native dialog, and redeems the code with `enroll` (joining §5).

import { type ApiOf, call, type Group, taking } from './bridge-contract';
import type { Result, ServerSession } from './servers';

/** The community a recovery link points to, checked against the link's fingerprint. */
export interface RecoveryPreview {
  readonly origin: string;
  readonly fingerprint: string;
  /** The community's name, from its discovery document. */
  readonly name: string;
  /** Whether this device has joined the server, with this fingerprint, and is signed in. */
  readonly joined: boolean;
  /** The fingerprint this device pinned for the origin, or `null` if it has not joined. */
  readonly pinnedFingerprint: string | null;
  /** Whether the server announces `recoveryLinks`; an older one cannot take the link. */
  readonly supported: boolean;
}

/** A recovery link redeemed. */
export interface Recovered {
  readonly session: ServerSession;
  /**
   * This device was already one of the member's devices: it signed in, and the link
   * stays unused (joining §5).
   */
  readonly already: boolean;
}

export const recoveryContract = {
  /**
   * Keeps a pasted recovery link in the main process and resolves its handle, or `null`
   * when `link` is not one (identity §13).
   */
  open: call<[link: string], string | null>(),
  /** The handle of the link the app was opened with, once; `null` when there is none. */
  take: call<[], string | null>(),
  /** Calls `listener` with the handle of each link opened while the app runs. */
  onLink: taking('take'),
  /** The community, checked against the link's fingerprint. Signs nothing. */
  inspect: call<[handle: string], Result<RecoveryPreview>>(),
  /**
   * Asks in a native dialog, then redeems the link with this device's key and `label`
   * (empty for none), and saves the server. `invalid_nickname` is a label that breaks
   * the nickname rules.
   */
  redeem: call<[handle: string, label: string], Result<Recovered>>(),
  /** Forgets the link, when the person leaves its screen. */
  discard: call<[handle: string]>(),
  /**
   * Copies a new recovery link to the system clipboard: only `<origin>/r/<code>#<fingerprint>`
   * with the fingerprint pinned for the joined server `origin`. The main process clears
   * the clipboard a while later if it still holds the link.
   */
  copyLink: call<[origin: string, link: string], Result<null>>(),
} satisfies Group;

export type RecoveryApi = ApiOf<typeof recoveryContract>;
