// The story of one outage, as the realtime client tells it: since when there has been no
// connection, what the problem looks like, and when the next attempt starts. A failed
// attempt is classified by asking the main process to probe the server, since a
// WebSocket that fails to open says nothing about why.

import type { Result, ServerProbe } from '../../shared/servers';
import type { Failure } from '../i18n/failures';
import type { Clock } from './ports';
import { type LinkProblem, linkProblem } from './problem';
import { isTransient, type RealtimeStatus } from './realtime-status';

export interface TroubleOptions {
  readonly origin: string;
  readonly clock: Clock;
  readonly online?: (() => boolean) | undefined;
  readonly probe?: ((origin: string) => Promise<Result<ServerProbe>>) | undefined;
  /** Whether an outage is being reported: running and not connected. */
  readonly active: () => boolean;
  readonly onStatus: (status: RealtimeStatus) => void;
  /** A probe found something no retry can fix, such as a new server key. */
  readonly fail: (failure: Failure) => void;
}

export class Trouble {
  private since = 0;
  private problem: LinkProblem = 'lost';
  private retryAt: number | undefined;
  private attempt = 0;

  constructor(private readonly options: TroubleOptions) {}

  /** An outage starts now, with no known cause. */
  begin(): number {
    this.since = this.options.clock.now();
    this.problem = 'lost';
    return this.since;
  }

  online(): boolean {
    return this.options.online?.() ?? true;
  }

  /** The next attempt starts at `retryAt`, or one is under way (`undefined`). */
  report(attempt: number, retryAt: number | undefined): void {
    this.attempt = attempt;
    this.retryAt = retryAt;
    const online = this.online();
    if (!online || this.problem === 'offline') {
      // Offline until the system says otherwise; once it does, the cause is unknown again.
      this.problem = online ? 'lost' : 'offline';
    }
    this.emit();
  }

  /** A failure the client already knows the cause of, such as a failed sign-in. */
  failed(failure: Failure): void {
    this.problem = linkProblem(failure, this.online());
  }

  set(problem: LinkProblem): void {
    if (this.problem !== problem) {
      this.problem = problem;
      this.emit();
    }
  }

  /** Asks why an attempt failed: offline, unreachable, or down behind a proxy. */
  classify(): void {
    const { probe, origin } = this.options;
    if (!this.online() || !probe) {
      this.set(linkProblem(undefined, this.online()));
      return;
    }
    probe(origin).then(
      (result) => this.probed(result),
      () => undefined,
    );
  }

  private probed(result: Result<ServerProbe>): void {
    if (!this.options.active()) {
      return;
    }
    if (result.ok) {
      this.set(linkProblem(undefined, this.online()));
      return;
    }
    const { ok: _, ...failure } = result;
    if (isTransient(failure)) {
      this.set(linkProblem(failure, this.online()));
    } else {
      this.options.fail(failure);
    }
  }

  private emit(): void {
    if (!this.options.active()) {
      return;
    }
    this.options.onStatus({
      state: 'reconnecting',
      since: this.since,
      attempt: this.attempt,
      retryAt: this.retryAt,
      problem: this.problem,
    });
  }
}
