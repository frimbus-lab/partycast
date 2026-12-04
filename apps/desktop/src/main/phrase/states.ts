// Each server's phrase as the main window may see it (chat.md §14): read with `GET
// /me/recovery` on the main process's own session when asked and kept a minute, and read
// again when a connection hears `recoveryUpdated` (the renderer passes only the origin;
// the frame's content is never trusted). A change this device queued shows as queued.

import type { Role } from '@partycast/protocol';

import type { ServerPhrase, ServerPhraseState } from '../../shared/recovery-phrase';
import type { Result } from '../../shared/servers';
import type { QueueClock } from '../devices/queue';
import type { ServerEntry } from '../servers/registry';
import type { PhraseState } from './wire';

/** How long a state read is shown before it is read again. */
const FRESH_MS = 60_000;

export type ReadState = (
  entry: ServerEntry,
) => Promise<Result<(PhraseState & { readonly role: Role }) | 'unsupported'>>;

interface Kept {
  readonly state: ServerPhraseState;
  readonly role: Role | undefined;
  readonly at: number;
}

export class ServerStates {
  private readonly kept = new Map<string, Kept>();

  constructor(
    private readonly ports: {
      readonly read: ReadState;
      readonly clock: Pick<QueueClock, 'now'>;
      readonly queued: (origin: string) => boolean;
    },
  ) {}

  /** Every server's state, reading those not read in the last minute. */
  async list(entries: readonly ServerEntry[]): Promise<ServerPhrase[]> {
    const stale = entries.filter((entry) => !this.fresh(entry.origin));
    await Promise.all(stale.map((entry) => this.refresh(entry)));
    return entries.map(({ origin, name }) => ({ origin, name, phrase: this.stateOf(origin) }));
  }

  /** Reads `entry` again now. */
  async refresh(entry: ServerEntry): Promise<void> {
    const result = await this.ports.read(entry);
    const at = this.ports.clock.now();
    if (!result.ok) {
      this.kept.set(entry.origin, { state: { state: 'unknown' }, role: undefined, at });
      return;
    }
    const role = result.value === 'unsupported' ? undefined : result.value.role;
    this.kept.set(entry.origin, { state: stateOf(entry, result.value), role, at });
  }

  /** The roles read so far, for the suggestions. */
  roles(): Role[] {
    return [...this.kept.values()].flatMap((kept) => (kept.role ? [kept.role] : []));
  }

  /** Origins where a first phrase waits that this device may approve now. */
  approvable(): Set<string> {
    return this.where(
      (state) => state.state === 'waiting' && state.action === 'set' && state.approvable,
    );
  }

  /** Origins where a change waits. */
  waiting(): Set<string> {
    return this.where((state) => state.state === 'waiting');
  }

  forget(): void {
    this.kept.clear();
  }

  private where(test: (state: ServerPhraseState) => boolean): Set<string> {
    return new Set([...this.kept].flatMap(([origin, kept]) => (test(kept.state) ? [origin] : [])));
  }

  private fresh(origin: string): boolean {
    const kept = this.kept.get(origin);
    return kept !== undefined && this.ports.clock.now() - kept.at < FRESH_MS;
  }

  private stateOf(origin: string): ServerPhraseState {
    const state = this.kept.get(origin)?.state ?? { state: 'unknown' };
    const settled = state.state !== 'none' && state.state !== 'unknown';
    return !settled && this.ports.queued(origin) ? { state: 'queued' } : state;
  }
}

function stateOf(entry: ServerEntry, read: PhraseState | 'unsupported'): ServerPhraseState {
  if (read === 'unsupported') {
    return { state: 'unsupported' };
  }
  const { pending } = read;
  if (!pending) {
    return read.set ? { state: 'inEffect' } : { state: 'none' };
  }
  const { action, effectiveAt, approvable, requestedBy } = pending;
  const fromThisDevice = entry.keyId !== undefined && requestedBy === entry.keyId;
  return { state: 'waiting', action, effectiveAt, approvable, fromThisDevice };
}
