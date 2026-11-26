// The server an administration view works on: its connection, for requests, and the
// state its store holds, which realtime events keep current.

import type { ServerConnection } from '../store/server-connection';
import type { ServerState } from '../store/server-state';

export interface AdminServer {
  readonly connection: ServerConnection;
  readonly state: ServerState;
}

/** The props of a settings tab. */
export interface TabProps {
  readonly server: AdminServer;
}
