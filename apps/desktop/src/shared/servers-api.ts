// The servers part of the preload bridge (`api.ts`): joining, signing in, forgetting and
// leaving the servers this device has joined. The main process signs in, pins
// fingerprints and keeps the network allowlist; the renderer gets session tokens.

import type {
  AddressPreview,
  InvitationPreview,
  Result,
  ServerProbe,
  ServerSession,
  ServerSummary,
} from './servers';

export interface ServersApi {
  list(): Promise<readonly ServerSummary[]>;
  /** Parses an invitation link and checks the server against its pinned fingerprint. */
  inspect(link: string): Promise<Result<InvitationPreview>>;
  /**
   * Joins with an invitation link (or signs in, for a member) and saves the server. A link
   * the app did not receive from the operating system needs the user's confirmation in a
   * native dialog first.
   */
  join(link: string, nickname: string): Promise<Result<ServerSession>>;
  /**
   * Reaches a server by its address and, if the person has one, its fingerprint
   * (joining.md §4): a server this device has not pinned is trusted only once the person
   * confirms its fingerprint in a native dialog. Sends nothing but the discovery request.
   */
  reach(address: string, fingerprint: string): Promise<Result<AddressPreview>>;
  /**
   * Joins a server `reach` trusted, with the server password, or with `null` for a
   * request where the server takes them, and saves it.
   */
  joinByAddress(
    origin: string,
    nickname: string,
    password: string | null,
  ): Promise<Result<ServerSession>>;
  /** A new session on a server this device has joined. */
  signIn(origin: string): Promise<Result<ServerSession>>;
  /**
   * Fetches a joined server's discovery document and checks it against the pin: whether
   * the server answers, is down behind its proxy (`server_down`) or cannot be reached,
   * and which versions it runs. Signs nothing.
   */
  probe(origin: string): Promise<Result<ServerProbe>>;
  /**
   * Removes a joined server and its pin, after the user confirms in a native dialog, so
   * an invitation with a new fingerprint can be joined. The server keeps the membership.
   */
  forget(origin: string): Promise<Result<null>>;
  /**
   * Leaves a joined server after the user confirms in a native dialog: the server
   * removes the membership (chat.md §9), then this device forgets the server.
   */
  leave(origin: string): Promise<Result<null>>;
  /** The latest invitation link opened with the app, once; `null` when there is none. */
  takeInvitation(): Promise<string | null>;
  /** Calls `listener` with each invitation link opened while the app runs. */
  onInvitation(listener: (link: string) => void): () => void;
  /**
   * Copies a new invitation's link to the system clipboard. The main process copies only
   * `<origin>/i/<code>#<fingerprint>` with the fingerprint pinned for the joined server
   * `origin`, and refuses anything else: the renderer has no clipboard permission.
   */
  copyInvitationLink(origin: string, link: string): Promise<Result<null>>;
  /**
   * Copies a watch link to the system clipboard (voice.md §8): only
   * `<origin>/watch#<code>` for the joined server `origin`; anything else is refused.
   */
  copyWatchLink(origin: string, link: string): Promise<Result<null>>;
}
