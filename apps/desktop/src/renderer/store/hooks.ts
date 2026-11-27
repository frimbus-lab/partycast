// React access to external stores.

import { useSyncExternalStore } from 'react';

import type { Settings } from '../../shared/settings';
import type { SettingsClient } from '../settings/settings-client';
import type { ServerConnection } from './server-connection';
import type { ServerState } from './server-state';

export function useServerState(connection: ServerConnection): ServerState {
  return useSyncExternalStore(connection.subscribe, connection.getState);
}

export function useSettings(client: SettingsClient): Settings {
  return useSyncExternalStore(client.subscribe, client.get);
}
