// One pairing's progress as the renderer sees it: phases, the other device's name and
// each server's status. Only these reach the renderer; no digit, code, key or bundle.

import type {
  LinkingEnd,
  LinkingPhase,
  LinkingRelay,
  LinkingState,
  LinkServerProgress,
  LinkServerStatus,
} from '../../shared/device-linking';

export class LinkProgress {
  #state: LinkingState;

  constructor(
    role: LinkingState['role'],
    relay: LinkingRelay,
    private readonly notify: (state: LinkingState) => void,
  ) {
    this.#state = { role, relay, phase: 'waiting', peer: null, servers: [] };
  }

  get state(): LinkingState {
    return this.#state;
  }

  /** Whether the pairing is over, done or ended. */
  get over(): boolean {
    return this.#state.phase === 'done' || this.#state.phase === 'ended';
  }

  phase(phase: LinkingPhase): void {
    this.set({ phase });
  }

  peer(label: string | null): void {
    this.set({ peer: label });
  }

  servers(servers: readonly LinkServerProgress[]): void {
    this.set({ servers });
  }

  /**
   * Sets one server's status; `reason` only for `failed`. A server tried again after the
   * pairing is over still changes.
   */
  server(origin: string, status: LinkServerStatus, reason?: string): void {
    const servers = this.#state.servers.map((server) => {
      if (server.origin !== origin) {
        return server;
      }
      const { reason: _, ...rest } = server;
      return { ...rest, status, ...(status === 'failed' && reason ? { reason } : {}) };
    });
    this.#state = { ...this.#state, servers };
    this.notify(this.#state);
  }

  /** Ends the pairing, unless it is over already. */
  end(reason: LinkingEnd): void {
    if (!this.over) {
      this.set({ phase: 'ended', end: reason });
    }
  }

  private set(change: Partial<LinkingState>): void {
    if (this.over) {
      return;
    }
    this.#state = { ...this.#state, ...change };
    this.notify(this.#state);
  }
}

/** A server's status from the error a guest reported or met (identity §15.4). */
export function statusOfError(error: string): LinkServerStatus {
  switch (error) {
    case 'key_in_use':
      return 'keyInUse';
    case 'unreachable':
    case 'server_down':
      return 'unreachable';
    case 'unsupported':
    case 'feature_disabled':
      return 'unsupported';
    default:
      return 'failed';
  }
}
