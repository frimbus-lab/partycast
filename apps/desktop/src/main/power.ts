import { powerMonitor } from 'electron';

import type { IdleSource } from './idle';

/**
 * `powerMonitor` as an idle source. Must be created after the app is ready. Lock events
 * exist on macOS and Windows only; on Linux a locked screen turns idle by its idle time.
 */
export function systemIdleSource(): IdleSource {
  return {
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    onPower: (listener) => {
      powerMonitor.on('lock-screen', () => listener('lock'));
      powerMonitor.on('unlock-screen', () => listener('unlock'));
      powerMonitor.on('suspend', () => listener('suspend'));
      powerMonitor.on('resume', () => listener('resume'));
    },
  };
}

/** Calls `listener` each time the system wakes from sleep. */
export function onSystemResume(listener: () => void): void {
  powerMonitor.on('resume', listener);
}
