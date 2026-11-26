import '@fontsource-variable/atkinson-hyperlegible-next';
import '@fontsource-variable/big-shoulders';
import './styles/tokens.css';
import './styles/base.css';
import './styles/join.css';
import './styles/shell.css';
import './styles/message.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import type { Services } from './app/services';
import { browserPorts } from './connection/browser';
import { PreferencesStore } from './preferences/preferences';
import { ServerConnections } from './store/server-connections';

const root = document.getElementById('root');
if (!root) {
  throw new Error('Missing #root element');
}

const services: Services = {
  bridge: window.partycast,
  connections: new ServerConnections(browserPorts(window.partycast)),
  preferences: new PreferencesStore(localStorageIfAvailable()),
  systemLanguages: navigator.languages,
};

createRoot(root).render(
  <StrictMode>
    <App services={services} />
  </StrictMode>,
);

function localStorageIfAvailable(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}
