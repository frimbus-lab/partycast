// Loads the server's profile (chat.md §8) beside the snapshot, trying again after a
// failure, waiting longer each time up to 30 seconds, so a client always learns whether
// the server has approval (ADR 0024). A newer load, or stopping, drops an older one.

import type { ServerProfile } from '@partycast/protocol';

import type { Clock, TimerHandle } from '../connection/ports';
import type { RestClient } from '../connection/rest';
import { fetchServerProfile } from './snapshot';

const MAX_DELAY = 30_000;

export class ProfileLoader {
  private loads = 0;
  private retry: TimerHandle | undefined;

  constructor(
    private readonly rest: RestClient,
    private readonly clock: Clock,
  ) {}

  /** Loads the profile, `undefined` from servers that predate it, and hands it to `loaded`. */
  load(loaded: (profile: ServerProfile | undefined) => void): void {
    this.stop();
    this.attempt(this.loads, 0, loaded);
  }

  stop(): void {
    this.loads += 1;
    if (this.retry !== undefined) {
      this.clock.clearTimeout(this.retry);
      this.retry = undefined;
    }
  }

  private attempt(load: number, failures: number, loaded: (p: ServerProfile | undefined) => void) {
    const again = () => {
      const delay = Math.min(MAX_DELAY, 1_000 * 2 ** failures);
      this.retry = this.clock.setTimeout(() => this.attempt(load, failures + 1, loaded), delay);
    };
    fetchServerProfile(this.rest).then(
      (result) => {
        if (load === this.loads) {
          result.ok ? loaded(result.value) : again();
        }
      },
      (error: unknown) => {
        console.error('Could not load the server’s profile', error);
        if (load === this.loads) {
          again();
        }
      },
    );
  }
}
