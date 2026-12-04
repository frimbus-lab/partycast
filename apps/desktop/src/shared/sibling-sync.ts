// What the renderer may know of the sibling messages linked devices exchange (ADR 0032):
// the states a person may need to see or act on, and nothing else. It never sees a
// sealed or opened message, an invitation code, a device id or a key; a notice is named
// by an opaque `ref`, valid while the app runs.

/** Where a device invitation a sibling sent stands on this device. */
export type InvitationStatus =
  /** Not redeemed yet: the server could not be reached. Tried again later by itself. */
  | 'unreachable'
  /** This device's key there is already another membership's (`key_in_use`). */
  | 'keyInUse'
  /** This device pins another key for the server's address. */
  | 'pinConflict'
  /** The server does not list devices: it needs an update. */
  | 'unsupported'
  /** The invitation ran out before this device could use it. */
  | 'expired'
  /** The server refused it for another reason. */
  | 'failed';

/** A server named in a notice. */
export interface NoticeServer {
  readonly origin: string;
  /** The community's name. */
  readonly name: string;
}

export type SiblingNotice =
  /** A sibling joined a server and invited this device, which has not joined it yet. */
  | {
      readonly kind: 'invitation';
      readonly ref: string;
      readonly server: NoticeServer;
      /** The sibling's name; `null` for none. */
      readonly device: string | null;
      readonly status: InvitationStatus;
      /** Unix seconds. */
      readonly expiresAt: number;
    }
  /** A sibling left a server this device is still on. */
  | {
      readonly kind: 'left';
      readonly ref: string;
      readonly server: NoticeServer;
      readonly device: string | null;
      /** Unix seconds: when this device heard of it. */
      readonly at: number;
    }
  /** Messages for a sibling not delivered yet: no shared server took them so far. */
  | { readonly kind: 'undelivered'; readonly device: string | null; readonly messages: number };

/** What sharing a server came to: invitations sent, the person said no, or nobody to ask. */
export type ShareOutcome = 'shared' | 'declined' | 'nothing';

/** What retrying an invitation came to: joined, or its new status. */
export type NoticeRetry = 'joined' | InvitationStatus | 'invalid';
