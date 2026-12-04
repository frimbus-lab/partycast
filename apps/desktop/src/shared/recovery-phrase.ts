// The recovery phrase (ADR 0033) as the main window sees it: what User Settings → Advanced →
// Identity and the banner may start and show. The words, the 128 bits, the recovery keys,
// the commitments and the snapshots stay in the main process and the secure window
// (`phrase-window.ts`); nothing here carries any of them. A flow opens the secure window
// and resolves once it closes; progress and per-server states are typed summaries.

/** What a phrase flow came to, once its window closed. */
export type FlowOutcome =
  /** It ran to the end: a phrase made, recovered or checked. */
  | 'done'
  /** The person closed the window or declined before anything changed. */
  | 'cancelled'
  /** Another phrase flow is open; it is brought to the front instead. */
  | 'busy';

/** What a change asked from the main window came to. */
export type ChangeOutcome =
  /** Done on every server that could take it; see `status()` for each. */
  | 'done'
  /** The person declined the native confirmation. */
  | 'cancelled'
  /** There was nothing to do: no phrase, no pending change, nothing approvable. */
  | 'nothing';

/** A server's phrase, from `GET /me/recovery` or `recoveryUpdated` (chat.md §14). */
export type ServerPhraseState =
  /** No phrase in effect and nothing pending. */
  | { readonly state: 'none' }
  /** A phrase is in effect. Whether it is the one this device trusts cannot be told. */
  | { readonly state: 'inEffect' }
  /** A change waits until `effectiveAt` (Unix seconds). */
  | {
      readonly state: 'waiting';
      /** `set` a first phrase, `replace`, `remove`; `unknown` for a newer action. */
      readonly action: 'set' | 'replace' | 'remove' | 'unknown';
      readonly effectiveAt: number;
      /** This device may approve it now (a first phrase asked by another device). */
      readonly approvable: boolean;
      /** This device asked for it. */
      readonly fromThisDevice: boolean;
    }
  /** A change this device made waits in its retry queue for the server to answer. */
  | { readonly state: 'queued' }
  /** The server does not announce `recovery`: it runs an older PartyCast. */
  | { readonly state: 'unsupported' }
  /** The server could not be asked just now. */
  | { readonly state: 'unknown' };

export interface ServerPhrase {
  readonly origin: string;
  readonly name: string;
  readonly phrase: ServerPhraseState;
}

/**
 * A change of the phrase another of the person's devices told this one of, which this
 * device has not trusted yet (identity §16.2). It is trusted when the person confirms it
 * here, or at `trustedAt` unless that device is signed out first.
 */
export interface PendingPhraseChange {
  /** The other device's name; `null` when it has none. */
  readonly device: string | null;
  /** Whether the phrase was removed rather than replaced. */
  readonly removal: boolean;
  /** Unix seconds when it arrived. */
  readonly arrivedAt: number;
  /** Unix seconds when it is trusted unless declined or its device is signed out. */
  readonly trustedAt: number;
}

/** Why the app suggests making a phrase now (ADR 0033, "When it is offered"). */
export type PhraseNudge =
  | 'secondServer'
  | 'linkedDevice'
  | 'moderator'
  /** The app has run for seven days without one. */
  | 'week'
  /** Asked once more of an owner, who would otherwise need the host's command line. */
  | 'owner';

export const PHRASE_NUDGES: readonly PhraseNudge[] = [
  'secondServer',
  'linkedDevice',
  'moderator',
  'week',
  'owner',
];

export interface PhraseStatus {
  /** Whether this device keeps the phrase's public keys, so it can check a phrase. */
  readonly kept: boolean;
  readonly pendingChange: PendingPhraseChange | null;
  /** Every joined server this device is not signed out of, in the order joined. */
  readonly servers: readonly ServerPhrase[];
  /** The suggestion to show, if any; dismissed with `dismissNudge`. */
  readonly nudge: PhraseNudge | null;
}

/** A recovery's outcome on one server, as the secure window shows it (ADR 0033). */
export type RecoverOutcome =
  | 'recovered'
  /** The phrase is not the phrase of a member there (or not yet in effect). */
  | 'notMember'
  /** This device's key there already belongs to another membership. */
  | 'keyInUse'
  | 'banned'
  /** It did not answer; it is tried again while the window is open. */
  | 'unreachable'
  /** It runs an older PartyCast, without `recovery`. */
  | 'tooOld'
  /** This device pins another identity for that address. */
  | 'pinConflict'
  | 'failed';

/** How a phrase is registered on one server once made. */
export type CommitOutcome =
  /** In effect now. */
  | 'set'
  /** It waits seven days, or a second device's approval. */
  | 'waits'
  /** It did not answer; it is tried again later, with backoff. */
  | 'queued'
  /** It runs an older PartyCast. */
  | 'unsupported'
  | 'failed';

/** A flow's progress, for a screen in the main window to follow. */
export type PhraseProgress =
  | { readonly flow: PhraseFlow; readonly stage: 'open' | 'closed' }
  | {
      readonly flow: 'create' | 'recover';
      readonly stage: 'committed';
      readonly servers: readonly { readonly name: string; readonly outcome: CommitOutcome }[];
    }
  | {
      readonly flow: 'recover';
      readonly stage: 'recovered';
      readonly servers: readonly { readonly name: string; readonly outcome: RecoverOutcome }[];
    };

export type PhraseFlow = 'create' | 'recover' | 'check';

/** `window.partycast.recoveryPhrase`: see the module comment. */
export interface RecoveryPhraseApi {
  status(): Promise<PhraseStatus>;
  /**
   * Opens the secure window to make a phrase; where one exists, it replaces it, at once
   * with "I have my current phrase", or after seven days on each server.
   */
  create(): Promise<FlowOutcome>;
  /** Opens the secure window to recover every membership on this device. */
  recover(): Promise<FlowOutcome>;
  /** Opens the secure window to check typed words against the phrase. Sends nothing. */
  check(): Promise<FlowOutcome>;
  /** Asks in a native dialog, then removes the phrase; each server waits seven days. */
  remove(): Promise<ChangeOutcome>;
  /** Asks in a native dialog, then trusts the pending change and approves it where it can. */
  confirmChange(): Promise<ChangeOutcome>;
  /** Drops the pending change; this device keeps trusting what it trusted. */
  declineChange(): Promise<ChangeOutcome>;
  /** Asks in a native dialog, then approves a pending first phrase this device trusts. */
  approve(): Promise<ChangeOutcome>;
  /** Asks in a native dialog, then cancels the change pending on every server. */
  cancelPending(): Promise<ChangeOutcome>;
  dismissNudge(nudge: PhraseNudge): Promise<void>;
  /** A connection heard `recoveryUpdated` from `origin`: the main process asks it again. */
  updated(origin: string): Promise<void>;
  /** Calls `listener` whenever `status()` may have changed. */
  onChange(listener: () => void): () => void;
  onProgress(listener: (progress: PhraseProgress) => void): () => void;
}

export const PhraseChannel = {
  status: 'phrase:status',
  create: 'phrase:create',
  recover: 'phrase:recover',
  check: 'phrase:check',
  remove: 'phrase:remove',
  confirmChange: 'phrase:confirm-change',
  declineChange: 'phrase:decline-change',
  approve: 'phrase:approve',
  cancelPending: 'phrase:cancel-pending',
  dismissNudge: 'phrase:dismiss-nudge',
  updated: 'phrase:updated',
  /** Main to the main window: `status()` may have changed. */
  changed: 'phrase:changed',
  /** Main to the main window: carries a `PhraseProgress`. */
  progress: 'phrase:progress',
} as const;

export const isPhraseNudge = (value: unknown): value is PhraseNudge =>
  typeof value === 'string' && (PHRASE_NUDGES as readonly string[]).includes(value);
