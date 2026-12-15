// Linking as the bridge offers it: one pairing at a time, as host or guest, its progress
// sent to the main window, and cancelling. Device invitations a server refused as
// `keyInUse` stay here, in memory, so the person can leave that other membership and try
// again; they are never written down, logged or sent to the renderer.

import type {
  LinkingJoin,
  LinkingStart,
  LinkingState,
  LinkServerStatus,
} from '../../shared/device-linking';
import { checkNickname } from '../../shared/nickname';
import { enrollOn, type GuestPorts, prepareGuest, type Retryable, runGuest } from './guest';
import { type HostPorts, openHostSlot, runHost } from './host';
import { LinkProgress, statusOfError } from './progress';
import { PairingEnded } from './relay';

export interface LinkingPorts {
  readonly host: HostPorts;
  readonly guest: GuestPorts;
  /** Tells the main window the state changed. */
  readonly notify: (state: LinkingState) => void;
}

interface Running {
  readonly abort: AbortController;
  readonly progress: LinkProgress;
}

export class LinkingService {
  #running: Running | undefined;
  /** Set while a start or join prepares, before its pairing runs. */
  #preparing = false;
  #last: LinkingState | null = null;
  readonly #retry = new Map<string, Retryable>();

  constructor(private readonly ports: LinkingPorts) {}

  get busy(): boolean {
    return this.#preparing || (this.#running !== undefined && !this.#running.progress.over);
  }

  state(): LinkingState | null {
    return this.#running?.progress.state ?? this.#last;
  }

  async start(): Promise<LinkingStart> {
    if (this.busy) {
      return { outcome: 'busy' };
    }
    this.#preparing = true;
    try {
      const slot = await openHostSlot(this.ports.host);
      if (!slot) {
        return { outcome: 'noRelay' };
      }
      const running = this.#begin('host', slot.invite.relay);
      this.#run(
        running,
        runHost(this.ports.host, { slot, ...running, signal: running.abort.signal }),
      );
      return { outcome: 'started', invite: slot.invite };
    } finally {
      this.#preparing = false;
    }
  }

  async join(code: string, label: string): Promise<LinkingJoin> {
    const checked = checkNickname(label);
    if (label.trim() !== '' && !checked.ok) {
      return { outcome: 'invalidLabel' };
    }
    if (this.busy) {
      return { outcome: 'busy' };
    }
    this.#preparing = true;
    try {
      const target = await prepareGuest(this.ports.guest, code);
      if ('outcome' in target) {
        return target;
      }
      const relay = { origin: target.invite.relay, name: target.name };
      const running = this.#begin('guest', relay);
      const name = checked.ok ? checked.nickname : null;
      const guest = { target, label: name, ...running, signal: running.abort.signal };
      this.#retry.clear();
      this.#run(
        running,
        runGuest(this.ports.guest, guest).then((refused) => this.#keep(refused)),
      );
      return { outcome: 'connecting', relay };
    } finally {
      this.#preparing = false;
    }
  }

  cancel(): void {
    this.#running?.abort.abort();
  }

  /** Tries a `keyInUse` server again, with the invitation kept from the pairing. */
  async retry(origin: string): Promise<LinkServerStatus> {
    const kept = this.#retry.get(origin);
    if (!kept) {
      return 'failed';
    }
    const outcome = await enrollOn(this.ports.guest, kept.server, kept.label);
    const status = outcome.joined ? 'joined' : statusOfError(outcome.error);
    if (status !== 'keyInUse') {
      this.#retry.delete(origin);
    }
    this.#running?.progress.server(origin, status, outcome.joined ? undefined : outcome.error);
    if (outcome.joined) {
      this.ports.guest.changed();
    }
    return status;
  }

  #begin(role: LinkingState['role'], relay: LinkingState['relay']): Running {
    const progress = new LinkProgress(role, relay, (state) => {
      this.#last = state;
      this.ports.notify(state);
    });
    this.#running = { abort: new AbortController(), progress };
    this.ports.notify(progress.state);
    return this.#running;
  }

  #keep(refused: readonly Retryable[]): void {
    for (const retry of refused) {
      this.#retry.set(retry.server.origin, retry);
    }
  }

  /** Follows a running pairing to its end; every failure becomes a typed ending. */
  #run({ progress }: Running, work: Promise<unknown>): void {
    work.then(
      () => progress.end('failed'),
      (error: unknown) => {
        if (error instanceof PairingEnded) {
          progress.end(error.reason);
        } else {
          // The error's name only: a message could carry what the channel held.
          const name = error instanceof Error ? error.name : 'Error';
          console.error(`Linking failed on this device (${name})`);
          progress.end('failed');
        }
      },
    );
  }
}
