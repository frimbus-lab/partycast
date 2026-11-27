// Round trips and reconnections of one server connection, for the network panel. Kept
// for the life of the connection, so the last minute survives a reconnect. Views read
// immutable snapshots through `useSyncExternalStore`.

import { Listeners } from '../app/listeners';

/** How far back the panel looks. */
export const STATS_WINDOW_MS = 60_000;

export interface RoundTrip {
  /** When the answer arrived, in milliseconds since the epoch. */
  readonly at: number;
  readonly ms: number;
}

export interface LinkSnapshot {
  /** When the current connection became ready; absent while disconnected. */
  readonly connectedAt: number | undefined;
  /** Connections made after the first one. */
  readonly reconnects: number;
  /** Round trips of the last minute, oldest first. */
  readonly samples: readonly RoundTrip[];
}

export interface LinkSummary {
  readonly current: number | undefined;
  readonly average: number | undefined;
  /** The mean difference between consecutive round trips. */
  readonly jitter: number | undefined;
}

export class LinkStats {
  private snapshot: LinkSnapshot = { connectedAt: undefined, reconnects: 0, samples: [] };
  private connections = 0;
  private readonly listeners = new Listeners();

  readonly subscribe = this.listeners.add;

  readonly getSnapshot = (): LinkSnapshot => this.snapshot;

  connected(at: number): void {
    this.connections += 1;
    const reconnects = Math.max(0, this.connections - 1);
    this.update({ ...this.snapshot, connectedAt: at, reconnects });
  }

  disconnected(): void {
    if (this.snapshot.connectedAt !== undefined) {
      this.update({ ...this.snapshot, connectedAt: undefined });
    }
  }

  record(ms: number, at: number): void {
    const samples = [...recent(this.snapshot.samples, at), { at, ms }];
    this.update({ ...this.snapshot, samples });
  }

  private update(snapshot: LinkSnapshot): void {
    this.snapshot = snapshot;
    this.listeners.emit();
  }
}

/** The samples of the minute before `now`. */
export function recent(samples: readonly RoundTrip[], now: number): RoundTrip[] {
  return samples.filter((sample) => sample.at > now - STATS_WINDOW_MS);
}

export function summarize(samples: readonly RoundTrip[]): LinkSummary {
  const values = samples.map((sample) => sample.ms);
  const differences = values.slice(1).map((value, index) => Math.abs(value - (values[index] ?? 0)));
  return {
    current: values.at(-1),
    average: mean(values),
    jitter: mean(differences),
  };
}

function mean(values: readonly number[]): number | undefined {
  return values.length === 0
    ? undefined
    : values.reduce((sum, value) => sum + value, 0) / values.length;
}
