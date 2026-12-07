import { AppSound } from './voice/app-audio/app-sound';
import { appAudioTrack, nextAppAudioPort } from './voice/app-audio/track';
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
import './styles/primitives.css';
import './styles/admin.css';
import './styles/recover.css';
import './styles/devices.css';
import './styles/title-bar.css';
import './styles/settings.css';
import './styles/voice.css';
import './styles/voice-view.css';
import './styles/watch-link.css';
import './styles/attachments.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import { Overlays } from './app/overlays';
import { PendingWork } from './app/pending-work';
import type { Services } from './app/services';
import { AppearanceClient } from './appearance/appearance-client';
import { PreviewCache } from './chat/attachments/previews';
import { UploadRegistry } from './chat/attachments/uploads';
import { DeletedMessages } from './chat/deleted';
import { DraftStore } from './chat/drafts';
import { OutboxRegistry } from './chat/outboxes';
import { RecentReaction } from './chat/reactions/recent';
import { browserClock, browserPorts } from './connection/browser';
import { browserMedia } from './devices/media';
import { browserHighlighting } from './markdown/browser-highlighting';
import { Navigation } from './navigation/navigation';
import { NotificationSettingsClient } from './notifications/settings-client';
import { cropToSquare } from './profile/crop';
import { browserUrls, PictureCache } from './profile/pictures';
import { ProfileSync } from './profile/sync';
import { importLegacyPreferences } from './settings/legacy';
import { SettingsClient } from './settings/settings-client';
import { followDeviceSignals } from './store/device-signals';
import { ServerConnections } from './store/server-connections';
import { UpdatesClient } from './updates/updates-client';
import { livekitRoom } from './voice/livekit-room';
import { installTestHooks, TestRooms } from './voice/test-hooks';
import { VoiceSession } from './voice/voice-session';
import { livekitWatchRoom } from './voice/watch-link/livekit-watch-room';
import { webAudioCues } from './voice/web-audio-cues';

const root = document.getElementById('root');
if (!root) {
  throw new Error('Missing #root element');
}

const settings = new SettingsClient(window.partycast.settings);
const media = browserMedia(navigator.mediaDevices, navigator.permissions);
const connections = new ServerConnections(browserPorts(window.partycast));
followDeviceSignals(connections, window.partycast.devices, window.partycast.recoveryPhrase);
const pendingWork = new PendingWork();
const testRooms = new TestRooms();

const services: Services = {
  bridge: window.partycast,
  connections,
  pictures: new PictureCache(connections),
  profileSync: new ProfileSync({
    connections,
    settings,
    clock: browserClock,
    pendingWork,
    picture: (digest) => window.partycast.profile.picture(digest),
  }),
  crop: cropToSquare,
  settings,
  appearance: new AppearanceClient(window.partycast),
  media,
  voice: new VoiceSession({
    createRoom: (events, devices) => livekitRoom(events, devices, testRooms.made),
    createWatchRoom: livekitWatchRoom,
    media,
    settings,
    capture: window.partycast.capture,
    appSound: new AppSound({
      bridge: window.partycast.appAudio,
      nextPort: nextAppAudioPort,
      track: appAudioTrack,
    }),
  }),
  cues: webAudioCues(),
  overlays: new Overlays(),
  clock: browserClock,
  outboxes: new OutboxRegistry(browserClock),
  drafts: new DraftStore(),
  uploads: new UploadRegistry(browserUrls),
  previews: new PreviewCache(connections, browserUrls),
  deletedMessages: new DeletedMessages(),
  recentReaction: new RecentReaction(),
  navigation: new Navigation(),
  notificationSettings: new NotificationSettingsClient(window.partycast.notifications),
  highlighting: browserHighlighting(browserClock),
  updates: new UpdatesClient(window.partycast.updates),
  pendingWork,
  systemLanguages: navigator.languages,
};

services.deletedMessages.follow(services.connections);
installTestHooks(window.partycast.app.testHooks, window, testRooms).catch((error: unknown) =>
  console.error('Could not ask whether to define the test hooks', error),
);

// The settings and themes load first, so the app opens in the chosen theme and language.
Promise.all([services.settings.load(), services.appearance.load()])
  .then(() => importLegacyPreferences(localStorageIfAvailable(), services.settings))
  .catch((error: unknown) => console.error('Could not load the settings', error))
  .finally(() =>
    createRoot(root).render(
      <StrictMode>
        <App services={services} />
      </StrictMode>,
    ),
  );

function localStorageIfAvailable(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}
