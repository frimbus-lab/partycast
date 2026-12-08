// Linking a new device through a joined server's pairing relay (ADR 0030), as the renderer
// sees it. The main process runs the whole pairing: it opens the slot, runs the handshake,
// shows the six digits in a native dialog on each device, makes the device invitations
// after a step-up confirmation, and sends or receives the bundle. The renderer starts,
// submits a code, cancels and watches progress; it never sees the digits' answer, a
// proof, an invitation code, a session key or the bundle.

import { type ApiOf, call, event, type Group, taking } from './bridge-contract';

/** The relay a pairing runs through: one of the host's servers. */
export interface LinkingRelay {
  readonly origin: string;
  /** The community's name. */
  readonly name: string;
}

/** What the host device shows for the new device to type or open. */
export interface LinkingInvite {
  readonly relay: LinkingRelay;
  /** `partycast://<host>/link/<slot>#<fingerprint>`, for a QR code or a chat. */
  readonly link: string;
  /** `XXXX-XXXX@<host>`, for typing. */
  readonly code: string;
  /** Unix seconds when the slot ends. */
  readonly expiresAt: number;
}

/** The outcome of starting a link on the host. */
export type LinkingStart =
  | { readonly outcome: 'started'; readonly invite: LinkingInvite }
  /** No joined server announces `pairing`, or none could open a slot just now. */
  | { readonly outcome: 'noRelay' }
  /** Another pairing is running; cancel it first. */
  | { readonly outcome: 'busy' };

/** The outcome of submitting a code or link on the new device. */
export type LinkingJoin =
  | { readonly outcome: 'connecting'; readonly relay: LinkingRelay }
  /** Not a short code or a pairing link (identity §15.1). */
  | { readonly outcome: 'invalidCode' }
  /** The device name breaks the nickname rules. */
  | { readonly outcome: 'invalidLabel' }
  /** The relay could not be reached. */
  | { readonly outcome: 'unreachable' }
  /** The server does not announce `pairing`, or speaks another protocol version. */
  | { readonly outcome: 'unsupported' }
  /** The link's fingerprint is not the relay's: the link was altered or the address moved. */
  | { readonly outcome: 'relayMismatch' }
  /** The person said no in the native dialog; nothing was sent. */
  | { readonly outcome: 'cancelled' }
  | { readonly outcome: 'busy' };

/** Why a pairing ended before it was done, each said in plain words by the renderer. */
export type LinkingEnd =
  /** The slot's 10 minutes ran out. */
  | 'expired'
  /** The other device left or closed the app. */
  | 'peerLeft'
  /** Too much was sent through the relay, or a message was over the limit. */
  | 'tooLarge'
  /** The relay refused the connection: an unknown or ended slot, a taken side, a limit. */
  | 'refused'
  /** A person said the digits differ, or declined to share. Nothing was shared. */
  | 'declined'
  /** Nobody answered the digits in time (2 minutes). */
  | 'timedOut'
  /** A message failed to open: it was changed, replayed or reordered on the way. */
  | 'undecryptable'
  /** The other side broke the handshake's commitment: someone tried to intercept it. */
  | 'tampered'
  /** A message this version cannot read, or one out of order. */
  | 'malformed'
  /** The relay stopped answering. */
  | 'unreachable'
  /** Cancelled on this device. */
  | 'cancelled'
  /** Something failed on this device, such as saving a file; the app's log says what. */
  | 'failed';

/** Where linking stands on one server. */
export type LinkServerStatus =
  /** Waiting for the new device to sign in there. */
  | 'pending'
  /** The new device is a member there now. */
  | 'joined'
  /** The new device's key already belongs to another member there (`key_in_use`). */
  | 'keyInUse'
  /** The server predates devices: its host must update it. */
  | 'unsupported'
  /** The server could not be reached; it follows later (ADR 0032). */
  | 'unreachable'
  /** Guest: the other device could not make an invitation here; it follows later. */
  | 'notInvited'
  /** Another failure, named by `reason`. */
  | 'failed';

export interface LinkServerProgress {
  readonly origin: string;
  readonly name: string;
  readonly status: LinkServerStatus;
  /** For `failed`: the error code, for the renderer to translate or show. */
  readonly reason?: string;
}

/** How far a pairing has come. */
export type LinkingPhase =
  /** The host waits for the new device, or the new device for the host. */
  | 'waiting'
  /** Both devices are connected; the person compares the digits in the native dialogs. */
  | 'comparing'
  /** The digits matched; the devices exchange what linking carries. */
  | 'transferring'
  /** The new device signs in to each server. */
  | 'enrolling'
  | 'done'
  | 'ended';

/** One pairing, as the renderer shows it. */
export interface LinkingState {
  /** This device's role: `host` links another, `guest` is being linked. */
  readonly role: 'host' | 'guest';
  readonly relay: LinkingRelay;
  readonly phase: LinkingPhase;
  /** The other device's name, once it is known; `null` for none. */
  readonly peer: string | null;
  readonly servers: readonly LinkServerProgress[];
  /** Why it ended, for `ended`. */
  readonly end?: LinkingEnd;
}

/**
 * `window.partycast.linking`. One pairing runs at a time. Every confirmation happens in
 * the main process's native dialogs, which the renderer cannot draw, answer or skip.
 */
export const linkingContract = {
  /**
   * Host: opens a slot on a joined server that announces `pairing`, and resolves what to
   * show. The pairing runs on in the main process; `onChange` follows it.
   */
  start: call<[], LinkingStart>(),
  /**
   * Guest, possibly at first run with no server: joins the pairing a short code or an app
   * link names, sending `label` as this device's name. The main process asks the person
   * in a native dialog before connecting, wherever the code or link came from.
   */
  join: call<[code: string, label: string], LinkingJoin>(),
  /** Ends the running pairing, if any; the other device sees `peerLeft`. */
  cancel: call(),
  /** The running or last pairing; `null` when none has run since the app started. */
  state: call<[], LinkingState | null>(),
  /** Calls `listener` with the state after each change. */
  onChange: event<[state: LinkingState]>(),
  /**
   * Guest: tries again a server that refused this device as `keyInUse`, after the person
   * left that other membership. Resolves the server's new status.
   */
  retry: call<[origin: string], LinkServerStatus>(),
  /** The latest pairing link opened with the app, once; `null` when there is none. */
  takeLink: call<[], string | null>(),
  /** Calls `listener` with each pairing link opened while the app runs. */
  onLink: taking('takeLink'),
} satisfies Group;

export type DeviceLinkingApi = ApiOf<typeof linkingContract>;

/** Short codes and links are short; longer input is refused unread. */
export const MAX_LINKING_CODE_LENGTH = 512;
