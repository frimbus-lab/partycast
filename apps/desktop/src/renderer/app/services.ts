// Everything the UI reaches outside React, built once by the composition root (main.tsx)
// and replaced with test doubles in component tests.

import { createContext, useContext } from 'react';

import type { DesktopApi } from '../../shared/api';
import type { PreferencesStore } from '../preferences/preferences';
import type { ServerConnections } from '../store/server-connections';

export interface Services {
  readonly bridge: DesktopApi;
  readonly connections: ServerConnections;
  readonly preferences: PreferencesStore;
  /** The operating system's preferred languages, e.g. `navigator.languages`. */
  readonly systemLanguages: readonly string[];
}

export const ServicesContext = createContext<Services | null>(null);

export function useServices(): Services {
  const services = useContext(ServicesContext);
  if (!services) {
    throw new Error('useServices needs a ServicesContext provider');
  }
  return services;
}
