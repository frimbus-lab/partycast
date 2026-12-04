// The running or last pairing, as the main process reports it after each change.

import { useEffect, useState } from 'react';

import type { LinkingState } from '../../shared/device-linking';
import { useServices } from '../app/services';

export function useLinkingState(): LinkingState | null {
  const { bridge } = useServices();
  const [state, setState] = useState<LinkingState | null>(null);
  useEffect(() => {
    const unsubscribe = bridge.linking.onChange(setState);
    // A change heard meanwhile is newer than what `state()` answers.
    bridge.linking.state().then(
      (current) => setState((heard) => heard ?? current),
      (error: unknown) => console.error('Could not read the linking state', error),
    );
    return unsubscribe;
  }, [bridge]);
  return state;
}
