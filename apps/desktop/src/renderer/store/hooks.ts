// React access to external stores.

import { useSyncExternalStore } from 'react';

import type { Preferences, PreferencesStore } from '../preferences/preferences';
import type { ServerConnection } from './server-connection';
import type { ServerState } from './server-state';

export function useServerState(connection: ServerConnection): ServerState {
  return useSyncExternalStore(connection.subscribe, connection.getState);
}

export function usePreferences(store: PreferencesStore): Preferences {
  return useSyncExternalStore(store.subscribe, store.get);
}
