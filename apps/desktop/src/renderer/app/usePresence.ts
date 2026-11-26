// Idle presence: the main process watches for inactivity, a locked screen and sleep, and
// the renderer reports the resulting status to every server it is connected to.

import { useEffect } from 'react';

import type { Services } from './services';

export function usePresenceReporting({ bridge, connections }: Services): void {
  useEffect(() => {
    let current = true;
    const unsubscribe = bridge.presence.onChange((status) => connections.setPresence(status));
    bridge.presence.status().then(
      (status) => current && connections.setPresence(status),
      (error: unknown) => console.error('Could not read the presence status', error),
    );
    return () => {
      current = false;
      unsubscribe();
    };
  }, [bridge, connections]);
}
