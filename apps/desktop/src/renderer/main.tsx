import '@fontsource-variable/figtree';
import '@fontsource-variable/figtree/wght-italic.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/join.css';
import './styles/shell.css';
import './styles/chat.css';
import './styles/message.css';
import './styles/actions.css';
import './styles/overlays.css';
import './styles/admin.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import type { Services } from './app/services';
import { DraftStore } from './chat/drafts';
import { OutboxRegistry } from './chat/outboxes';
import { browserClock, browserPorts } from './connection/browser';
import { browserHighlighting } from './markdown/browser-highlighting';
import { Navigation } from './navigation/navigation';
import { NotificationSettingsClient } from './notifications/settings-client';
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
  clock: browserClock,
  outboxes: new OutboxRegistry(browserClock),
  drafts: new DraftStore(),
  navigation: new Navigation(),
  notificationSettings: new NotificationSettingsClient(window.partycast.notifications),
  highlighting: browserHighlighting(browserClock),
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
