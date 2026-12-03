// Whose recovery keys this device trusts (identity §16.2, ADR 0033). A device commits the
// keys it trusts on servers it joins later and seals snapshots to them, so a stolen,
// unlocked device must not be able to make its siblings trust an attacker's phrase:
//
// - keys this device derives itself, and the bundle's on a newly linked device, are
//   trusted at once (`adoptOwn`);
// - a sibling's `recovery` message is trusted at once only with a proof by the key this
//   device trusts; any other is a pending change, shown to the person;
// - a pending change is trusted when the person confirms it, or seven days after it
//   arrived unless its sender was revoked first; it is dropped when the sender is
//   revoked before then, when the person declines, or when another change is trusted.
//
// Revocation is read from the directory's `revokedAt` whenever the change is settled, so
// the order in which a revocation and the end of the wait are noticed does not matter.
// The trusted keys live in the directory (`devices.json`); the pending change in its own
// private file, so both survive a restart. Time is a port.

import type { DeviceDirectory, DirectoryStorage } from '../devices/directory';
import type { RecoveryKeys } from '../devices/directory-file';
import type { QueueClock } from '../devices/queue';
import { Serial } from '../serial';
import {
  type PendingChange,
  parseTrust,
  serializeTrust,
  UnrecognizedTrustError,
} from './trust-file';

/** How long a sibling's unproven change waits: as long as a server waits (ADR 0033). */
export const TRUST_WAIT_S = 7 * 24 * 60 * 60;

/** A sibling's `recovery` message: the keys, and the proof by the old phrase, if any. */
export interface RecoveryChange {
  readonly recovery: RecoveryKeys | null;
  readonly proof?: string;
}

export interface TrustPorts {
  readonly storage: DirectoryStorage;
  readonly directory: Pick<DeviceDirectory, 'recovery' | 'setRecovery' | 'find'>;
  readonly clock: QueueClock;
  /** Whether `proof` is the recovery key `current`'s signature of the change to `next`. */
  readonly verify: (current: string, next: RecoveryKeys | null, proof: string) => boolean;
  /**
   * Hears each change of the trusted keys, once stored: the servers are told, and a flow
   * that trusts keys ends once they are.
   */
  readonly trusted: (keys: RecoveryKeys | null) => Promise<void>;
  /** Hears each change of the pending change. */
  readonly changed: () => void;
}

export class RecoveryTrust {
  private readonly serial = new Serial();
  private timer: unknown;

  private constructor(
    private pendingChange: PendingChange | null,
    private readonly ports: TrustPorts,
  ) {}

  static async open(ports: TrustPorts): Promise<RecoveryTrust> {
    const trust = new RecoveryTrust(await load(ports.storage), ports);
    await trust.settle();
    return trust;
  }

  /** The keys this device trusts, or `null` for none. */
  get trusted(): RecoveryKeys | null {
    return this.ports.directory.recovery ?? null;
  }

  /** The pending change, as of the last settle. */
  get pending(): PendingChange | null {
    return this.pendingChange;
  }

  /** Keys this device derived itself, or `null` when the person removed the phrase here. */
  adoptOwn(keys: RecoveryKeys | null): Promise<void> {
    return this.serial.run(() => this.adopt(keys));
  }

  /** A sibling's `recovery` message, which passed every check of identity §16. */
  received(change: RecoveryChange, from: string, sentAt: number): Promise<void> {
    return this.serial.run(async () => {
      const next = change.recovery;
      const current = this.trusted;
      if (same(current, next)) {
        return;
      }
      const proven = current !== null && change.proof !== undefined;
      if (proven && this.ports.verify(current.key, next, change.proof as string)) {
        return this.adopt(next);
      }
      if (this.pendingChange && this.pendingChange.sentAt > sentAt) {
        return;
      }
      const arrivedAt = this.now();
      await this.store({ keys: next, from, sentAt, arrivedAt });
    });
  }

  /** The person confirmed the pending change: trusted now. Resolves the keys trusted. */
  confirm(): Promise<{ readonly keys: RecoveryKeys | null } | undefined> {
    return this.serial.run(async () => {
      await this.settleNow();
      const pending = this.pendingChange;
      if (!pending) {
        return undefined;
      }
      await this.adopt(pending.keys);
      return { keys: pending.keys };
    });
  }

  /** The person declined the pending change. Resolves whether there was one. */
  decline(): Promise<boolean> {
    return this.serial.run(async () => {
      const had = this.pendingChange !== null;
      if (had) {
        await this.store(null);
      }
      return had;
    });
  }

  /** Applies the rule at the time now: drops or trusts a change whose fate is decided. */
  settle(): Promise<void> {
    return this.serial.run(() => this.settleNow());
  }

  stop(): void {
    this.ports.clock.clearTimeout(this.timer);
    this.timer = undefined;
  }

  private async settleNow(): Promise<void> {
    const pending = this.pendingChange;
    if (!pending) {
      return;
    }
    const due = pending.arrivedAt + TRUST_WAIT_S;
    const sender = this.ports.directory.find(pending.from);
    const revokedAt = sender && 'revokedAt' in sender ? sender.revokedAt : undefined;
    if (!sender || (revokedAt !== undefined && revokedAt < due)) {
      return this.store(null);
    }
    if (this.now() >= due) {
      return this.adopt(pending.keys);
    }
    this.schedule(due);
  }

  private async adopt(keys: RecoveryKeys | null): Promise<void> {
    const changed = !same(this.trusted, keys);
    await this.ports.directory.setRecovery(keys);
    await this.store(null);
    if (changed) {
      await this.ports.trusted(keys).catch((error: unknown) => {
        console.warn('Could not follow the new recovery keys', error);
      });
    }
  }

  private async store(pending: PendingChange | null): Promise<void> {
    await this.ports.storage.write(serializeTrust(pending));
    this.pendingChange = pending;
    this.stop();
    if (pending) {
      this.schedule(pending.arrivedAt + TRUST_WAIT_S);
    }
    this.ports.changed();
  }

  /** One timer, for the end of the wait; settling then trusts or drops the change. */
  private schedule(due: number): void {
    const { clock } = this.ports;
    clock.clearTimeout(this.timer);
    const wait = Math.max(0, due * 1000 - clock.now());
    this.timer = clock.setTimeout(() => {
      this.timer = undefined;
      this.settle().catch((error: unknown) => console.error('Could not settle the phrase', error));
    }, wait);
  }

  private now(): number {
    return Math.floor(this.ports.clock.now() / 1000);
  }
}

function same(a: RecoveryKeys | null, b: RecoveryKeys | null): boolean {
  return a === null || b === null ? a === b : a.key === b.key && a.boxKey === b.boxKey;
}

async function load(storage: DirectoryStorage): Promise<PendingChange | null> {
  const text = await storage.read();
  try {
    return text === undefined ? null : parseTrust(text);
  } catch (error) {
    if (!(error instanceof UnrecognizedTrustError)) {
      throw error;
    }
    // Losing a pending change only keeps the keys this device already trusts.
    console.warn(`${error.message}; setting it aside`);
    await storage.setAside();
    return null;
  }
}
