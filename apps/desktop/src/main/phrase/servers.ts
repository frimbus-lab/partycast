// The phrase across every joined server (ADR 0033): commitments the person confirmed,
// commitments of the trusted keys on servers that have none yet (a server joined later),
// approvals, cancellations, and the sealed snapshot of the server list, written again
// whenever the list or the trusted keys change. What a server does not take now goes to
// the retry queue. Every commitment and seal is of the keys this device trusts
// (`trust.ts`), never of keys only pending.

import { createHash } from 'node:crypto';

import type { SnapshotServer } from '@partycast/identity';
import type { Outcome } from '../../shared/phrase-window';
import type { CommitOutcome } from '../../shared/recovery-phrase';
import type { RecoveryKeys } from '../devices/directory-file';
import type { Delivery } from '../devices/queue';
import type { StepUpGrant } from '../devices/step-up';
import { Serial } from '../serial';
import type { ServerEntry, ServerRegistry } from '../servers/registry';
import {
  approveOn,
  cancelOn,
  commitOn,
  commitOutcome,
  deliveryOf,
  isTransient,
  type OnServerPorts,
  snapshotOn,
  stateOn,
} from './on-server';
import type { PhraseQueue } from './queue';
import type { PhraseTask } from './queue-file';

export interface PhraseServersPorts extends OnServerPorts {
  readonly registry: Pick<ServerRegistry, 'list'>;
  readonly queue: Pick<PhraseQueue, 'add' | 'snapshot' | 'setSnapshot' | 'forget'>;
  /** The keys this device trusts now. */
  readonly trusted: () => RecoveryKeys | null;
  /**
   * A grant for commitments of keys the person already trusted: on servers joined later,
   * and on retries from the queue (as revocations are retried, ADR 0031).
   */
  readonly confirmed: () => StepUpGrant;
  /** Unix seconds. */
  readonly now: () => number;
}

export class PhraseServers {
  private readonly serial = new Serial();
  private known: ReadonlySet<string>;

  constructor(private readonly ports: PhraseServersPorts) {
    this.known = new Set(this.joined().map((entry) => entry.origin));
  }

  /** The servers this device can still use. */
  joined(): readonly ServerEntry[] {
    return this.ports.registry.list().filter((entry) => !entry.signedOut);
  }

  /** The servers to name in a confirmation: every one but those without `recovery`. */
  async supporting(): Promise<ServerEntry[]> {
    const entries: ServerEntry[] = [];
    for (const entry of this.joined()) {
      const state = await stateOn(this.ports, entry);
      if (!(state.ok && state.value === 'unsupported')) {
        entries.push(entry);
      }
    }
    return entries;
  }

  /** Registers `keys` (or removes the phrase) on `entries`, after the person confirmed. */
  commitAll(
    keys: RecoveryKeys | null,
    grant: StepUpGrant,
    entries: readonly ServerEntry[] = this.joined(),
  ): Promise<Outcome<CommitOutcome>[]> {
    return this.serial.run(async () => {
      const outcomes: Outcome<CommitOutcome>[] = [];
      for (const entry of entries) {
        const outcome = commitOutcome(await commitOn(this.ports, entry, keys, grant));
        if (outcome === 'queued') {
          await this.ports.queue.add({ kind: 'commit', ...task(entry), keys });
        }
        outcomes.push({ name: entry.name, outcome });
      }
      return outcomes;
    });
  }

  /** The list of servers changed: new ones get the trusted commitment, all a snapshot. */
  serversChanged(): Promise<void> {
    return this.serial.run(async () => {
      const entries = this.joined();
      const added = entries.filter((entry) => !this.known.has(entry.origin));
      for (const origin of this.known) {
        if (!entries.some((entry) => entry.origin === origin)) {
          await this.ports.queue.forget(origin);
        }
      }
      this.known = new Set(entries.map((entry) => entry.origin));
      await this.ensureCommitted(added);
      await this.writeSnapshots(false);
    });
  }

  /** The trusted keys changed: servers with no phrase get them, and every snapshot. */
  trustChanged(): Promise<void> {
    return this.serial.run(async () => {
      await this.ensureCommitted(this.joined());
      await this.writeSnapshots(true);
    });
  }

  /** Approves the first phrase pending wherever this device may, for `keys`. */
  approveAll(keys: RecoveryKeys, grant: StepUpGrant, origins: ReadonlySet<string>) {
    return this.serial.run(async () => {
      let approved = 0;
      for (const entry of this.joined().filter((e) => origins.has(e.origin))) {
        const result = await approveOn(this.ports, entry, keys, grant);
        approved += result.ok && result.value !== 'unsupported' ? 1 : 0;
      }
      return approved;
    });
  }

  /** Cancels the change pending on `origins`; resolves how many servers cancelled one. */
  cancelAll(origins: ReadonlySet<string>): Promise<number> {
    return this.serial.run(async () => {
      let cancelled = 0;
      for (const entry of this.joined().filter((e) => origins.has(e.origin))) {
        const result = await cancelOn(this.ports, entry);
        cancelled += result.ok && result.value !== 'unsupported' ? 1 : 0;
      }
      return cancelled;
    });
  }

  /** Delivers a task from the queue; one for keys no longer trusted is moot. */
  async deliver(queued: PhraseTask): Promise<Delivery> {
    const keys = this.ports.trusted();
    if (queued.kind === 'commit') {
      if (!same(queued.keys, keys)) {
        return 'done';
      }
      return deliveryOf(await commitOn(this.ports, queued, keys, this.ports.confirmed()));
    }
    if (!keys) {
      return 'done';
    }
    return deliveryOf(await snapshotOn(this.ports, queued, this.sealing(keys)));
  }

  /** Commits the trusted keys on each of `entries` that has no phrase and nothing pending. */
  private async ensureCommitted(entries: readonly ServerEntry[]): Promise<void> {
    const keys = this.ports.trusted();
    if (!keys) {
      return;
    }
    for (const entry of entries) {
      const state = await stateOn(this.ports, entry);
      const empty = state.ok && state.value !== 'unsupported' && !state.value.set;
      if (empty && !state.value.pending) {
        await this.commitLater(entry, keys);
      } else if (isTransient(state)) {
        await this.ports.queue.add({ kind: 'commit', ...task(entry), keys });
      }
    }
  }

  private async commitLater(entry: ServerEntry, keys: RecoveryKeys): Promise<void> {
    const outcome = commitOutcome(await commitOn(this.ports, entry, keys, this.ports.confirmed()));
    if (outcome === 'queued') {
      await this.ports.queue.add({ kind: 'commit', ...task(entry), keys });
    }
  }

  /** Writes the snapshot on every server, unless it was written for this list and keys. */
  private async writeSnapshots(force: boolean): Promise<void> {
    const keys = this.ports.trusted();
    if (!keys) {
      return;
    }
    const sealing = this.sealing(keys);
    const digest = snapshotDigest(keys, sealing.servers);
    if (!force && digest === this.ports.queue.snapshot) {
      return;
    }
    for (const entry of this.joined()) {
      const result = await snapshotOn(this.ports, entry, sealing);
      if (isTransient(result)) {
        await this.ports.queue.add({ kind: 'snapshot', ...task(entry) });
      }
    }
    await this.ports.queue.setSnapshot(digest);
  }

  private sealing(keys: RecoveryKeys) {
    const servers: SnapshotServer[] = this.joined().map(({ origin, fingerprint, key, name }) => ({
      origin,
      fingerprint,
      key,
      name,
    }));
    return { keys, servers, at: this.ports.now() };
  }
}

function task({ origin, fingerprint, name }: ServerEntry) {
  return { origin, fingerprint, name };
}

function same(a: RecoveryKeys | null, b: RecoveryKeys | null): boolean {
  return a === null || b === null ? a === b : a.key === b.key && a.boxKey === b.boxKey;
}

/** What a snapshot was written for: the box key and the list, never written anywhere else. */
function snapshotDigest(keys: RecoveryKeys, servers: readonly SnapshotServer[]): string {
  const text = JSON.stringify({ boxKey: keys.boxKey, servers });
  return createHash('sha256').update(text).digest('hex');
}
