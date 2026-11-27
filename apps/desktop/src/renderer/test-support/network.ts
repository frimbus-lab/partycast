// A test double of the `NetworkSignals` port: online until a test says otherwise, and
// wakes delivered when the test plays them.

import type { ServerProbe } from '../../shared/servers';
import { Listeners } from '../app/listeners';
import type { NetworkSignals } from '../connection/ports';
import type { Wake } from '../connection/realtime-status';

/** What a probe of a healthy test server reports. */
export const HEALTHY_PROBE: ServerProbe = {
  softwareVersion: '1.2.3',
  protocol: { min: 1, max: 1 },
  media: [],
};

export class FakeNetwork implements NetworkSignals {
  isOnline = true;
  private readonly listeners = new Listeners<[Wake]>();

  readonly online = (): boolean => this.isOnline;

  readonly onWake = this.listeners.add;

  /** Plays a network change; `online` and `offline` also set what `online()` says. */
  wake(reason: Wake): void {
    if (reason === 'online' || reason === 'offline') {
      this.isOnline = reason === 'online';
    }
    this.listeners.emit(reason);
  }
}
