// The servers part of the preload bridge (`api.ts`): joining, signing in, forgetting and
// leaving the servers this device has joined. The main process signs in, pins
// fingerprints and keeps the network allowlist; the renderer gets session tokens.

import { type ApiOf, call, type Group, taking } from './bridge-contract';
import type {
  AddressPreview,
  InvitationPreview,
  Result,
  ServerProbe,
  ServerSession,
  ServerSummary,
} from './servers';

export const serversContract = {
  list: call<[], readonly ServerSummary[]>(),
  /** Parses an invitation link and checks the server against its pinned fingerprint. */
  inspect: call<[link: string], Result<InvitationPreview>>(),
  /**
   * Joins with an invitation link (or signs in, for a member) and saves the server. A link
   * the app did not receive from the operating system needs the user's confirmation in a
   * native dialog first.
   */
  join: call<[link: string, nickname: string], Result<ServerSession>>(),
  /**
   * Reaches a server by its address and, if the person has one, its fingerprint
   * (joining.md §4): a server this device has not pinned is trusted only once the person
   * confirms its fingerprint in a native dialog. Sends nothing but the discovery request.
   */
  reach: call<[address: string, fingerprint: string], Result<AddressPreview>>(),
  /**
   * Joins a server `reach` trusted, with the server password, or with `null` for a
   * request where the server takes them, and saves it.
   */
  joinByAddress: call<
    [origin: string, nickname: string, password: string | null],
    Result<ServerSession>
  >(),
  /** A new session on a server this device has joined. */
  signIn: call<[origin: string], Result<ServerSession>>(),
  /**
   * Fetches a joined server's discovery document and checks it against the pin: whether
   * the server answers, is down behind its proxy (`server_down`) or cannot be reached,
   * and which versions it runs. Signs nothing.
   */
  probe: call<[origin: string], Result<ServerProbe>>(),
  /**
   * Removes a joined server and its pin, after the user confirms in a native dialog, so
   * an invitation with a new fingerprint can be joined. The server keeps the membership.
   */
  forget: call<[origin: string], Result<null>>(),
  /**
   * Leaves a joined server after the user confirms in a native dialog: the server
   * removes the membership (chat.md §9), then this device forgets the server.
   */
  leave: call<[origin: string], Result<null>>(),
  /** The latest invitation link opened with the app, once; `null` when there is none. */
  takeInvitation: call<[], string | null>(),
  /** Calls `listener` with each invitation link opened while the app runs. */
  onInvitation: taking('takeInvitation'),
  /**
   * Copies a new invitation's link to the system clipboard. The main process copies only
   * `<origin>/i/<code>#<fingerprint>` with the fingerprint pinned for the joined server
   * `origin`, and refuses anything else: the renderer has no clipboard permission.
   */
  copyInvitationLink: call<[origin: string, link: string], Result<null>>(),
  /**
   * Copies a watch link to the system clipboard (voice.md §8): only
   * `<origin>/watch#<code>` for the joined server `origin`; anything else is refused.
   */
  copyWatchLink: call<[origin: string, link: string], Result<null>>(),
} satisfies Group;

export type ServersApi = ApiOf<typeof serversContract>;
