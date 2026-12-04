// Receiving sibling messages (identity §16, chat.md §13): on an `inbox` event and after
// every `ready`, this device lists its inbox on that server, on the main process's own
// session, and for each message runs the five checks in order, refuses one sent outside
// the 30-day window, records its id, acts on it, and deletes it from the server. What
// fails a check, does not open, or names an unknown type is dropped silently, and
// deleted too, so it does not come back forever.
//
// A server controls what it lists and when, so a round reads at most the 200 messages a
// key may have, rounds on one server never overlap, and a server that signals again and
// again gets at most one round every `MIN_ROUND_MS`, the signals between coalesced.

import { SiblingError, type SiblingPayload } from '@partycast/identity';

import type { DeviceDirectory } from '../devices/directory';
import type { QueueClock } from '../devices/queue';
import type { DeviceSessions } from '../devices/sessions';
import type { ServerNetwork } from '../servers/network';
import type { ServerEntry, ServerRegistry } from '../servers/registry';
import { success } from '../servers/result';
import type { SiblingChecks } from '../sibling-keys';
import type { Received } from './apply';
import { parseSiblingMessage, type SiblingMessage } from './messages';
import { SEEN_WINDOW_S, type SeenIds } from './seen';
import { deleteInbox, type Listed, listInbox } from './wire';

/** At most one round on a server in this long. */
export const MIN_ROUND_MS = 2_000;
/** A message dated this far in the future is refused: a clock that wrong is no sibling's. */
export const MAX_SKEW_S = 24 * 60 * 60;

export interface ReceiverPorts {
  /** A network that reads bodies as large as a full inbox. */
  readonly network: ServerNetwork;
  readonly sessions: Pick<DeviceSessions, 'run'>;
  readonly registry: Pick<ServerRegistry, 'get'>;
  readonly directory: Pick<DeviceDirectory, 'self' | 'signKeyOf'>;
  readonly open: (wire: string, checks: SiblingChecks) => SiblingPayload;
  readonly seen: Pick<SeenIds, 'has' | 'add'>;
  readonly apply: (message: SiblingMessage, received: Received) => Promise<void>;
  readonly clock: QueueClock;
  /** Runs after each round, e.g. retrying invitations now that a server answers. */
  readonly afterRound?: () => Promise<void>;
}

interface ServerRounds {
  running: Promise<void> | undefined;
  again: boolean;
  lastAt: number;
  timer: unknown;
}

export class SiblingReceiver {
  private readonly rounds = new Map<string, ServerRounds>();

  constructor(private readonly ports: ReceiverPorts) {}

  /** `origin` signalled its inbox (an `inbox` event, or `ready`): reads it soon. */
  signal(origin: string): void {
    const entry = this.ports.registry.get(origin);
    if (!entry || entry.signedOut) {
      return;
    }
    const rounds = this.rounds.get(origin) ?? {
      running: undefined,
      again: false,
      lastAt: -Infinity,
      timer: undefined,
    };
    this.rounds.set(origin, rounds);
    if (rounds.running || rounds.timer !== undefined) {
      rounds.again = true;
      return;
    }
    const wait = rounds.lastAt + MIN_ROUND_MS - this.ports.clock.now();
    if (wait > 0) {
      rounds.timer = this.ports.clock.setTimeout(() => {
        rounds.timer = undefined;
        this.signal(origin);
      }, wait);
      return;
    }
    this.start(origin, rounds);
  }

  /** Resolves once no round is running or waiting on `origin`, for tests and shutdown. */
  async settled(origin: string): Promise<void> {
    await this.rounds.get(origin)?.running;
  }

  private start(origin: string, rounds: ServerRounds): void {
    rounds.again = false;
    rounds.lastAt = this.ports.clock.now();
    rounds.running = this.round(origin)
      .catch((error: unknown) => console.error('Could not read the sibling inbox', error))
      .finally(() => {
        rounds.running = undefined;
        if (rounds.again) {
          this.signal(origin);
        }
      });
  }

  private async round(origin: string): Promise<void> {
    const entry = this.ports.registry.get(origin);
    if (!entry || entry.signedOut) {
      return;
    }
    const { network, sessions } = this.ports;
    const handled = await sessions.run(entry, async (session) => {
      if (!session.inbox) {
        return success(null);
      }
      const on = { origin, token: session.token };
      const listed = await listInbox(network, on);
      if (!listed.ok) {
        return listed;
      }
      for (const message of listed.value) {
        await this.handle(entry, message);
        await deleteInbox(network, { ...on, id: message.id });
      }
      return success(null);
    });
    if (!handled.ok) {
      console.warn(`Could not read the sibling inbox on ${origin}: ${handled.reason}`);
    }
    await this.ports.afterRound?.();
  }

  /** Checks, records and applies one message; anything that fails is dropped. */
  private async handle(entry: ServerEntry, { sealed }: Listed): Promise<void> {
    const payload = sealed === null ? undefined : this.checked(entry, sealed);
    const now = Math.floor(this.ports.clock.now() / 1000);
    if (!payload || payload.sentAt < now - SEEN_WINDOW_S || payload.sentAt > now + MAX_SKEW_S) {
      return;
    }
    await this.ports.seen.add(payload.id, now);
    const message = parseSiblingMessage(payload.type, payload.body);
    if (!message) {
      return;
    }
    try {
      await this.ports.apply(message, { from: payload.from, entry, sentAt: payload.sentAt });
    } catch (error) {
      const name = error instanceof Error ? error.name : 'Error';
      console.warn(`Could not apply a ${message.type} sibling message (${name})`);
    }
  }

  private checked(entry: ServerEntry, wire: string): SiblingPayload | undefined {
    const { directory, seen } = this.ports;
    try {
      return this.ports.open(wire, {
        server: entry.fingerprint,
        deviceId: directory.self.deviceId,
        directory: (deviceId) => directory.signKeyOf(deviceId),
        seen: (id) => seen.has(id),
      });
    } catch (error) {
      if (!(error instanceof SiblingError)) {
        console.warn('Could not open a sibling message');
      }
      return undefined;
    }
  }
}
