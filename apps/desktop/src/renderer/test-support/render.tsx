// Renders UI with the services and translator App would provide, around test doubles.

import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { type Mock, vi } from 'vitest';
import type { InvitationPreview } from '../../shared/servers';
import { Overlays } from '../app/overlays';
import { PendingWork } from '../app/pending-work';
import { type Services, ServicesContext } from '../app/services';
import { AppearanceClient } from '../appearance/appearance-client';
import { PreviewCache } from '../chat/attachments/previews';
import { UploadRegistry } from '../chat/attachments/uploads';
import { DeletedMessages } from '../chat/deleted';
import { DraftStore } from '../chat/drafts';
import { OutboxRegistry } from '../chat/outboxes';
import { RecentReaction } from '../chat/reactions/recent';
import type { ConnectionPorts, HttpFetch } from '../connection/ports';
import { I18nContext } from '../i18n/context';
import { createTranslator, type Locale } from '../i18n/translate';
import { Navigation } from '../navigation/navigation';
import { NotificationSettingsClient } from '../notifications/settings-client';
import { PictureCache } from '../profile/pictures';
import { ProfileSync } from '../profile/sync';
import { SettingsClient } from '../settings/settings-client';
import { ServerConnections } from '../store/server-connections';
import { UpdatesClient } from '../updates/updates-client';
import type { CuePort } from '../voice/cues';
import { VoiceSession } from '../voice/voice-session';
import { FakeAppSound } from './app-sound';
import { BUILT_IN_SUMMARIES, type FakeBridge, fakeBridge } from './bridge';
import { FakeClock } from './clock';
import { inProcessHighlighting } from './highlighting';
import { FakeMedia } from './media';
import { FakeNetwork } from './network';
import { FakeSockets } from './sockets';
import { FakeRooms } from './voice-room';
import { FakeWatchRooms } from './watch-room';

export const ORIGIN = 'https://amigos.example.com';
export const FINGERPRINT = 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv';
export const LINK = `${ORIGIN}/i/welcome#${FINGERPRINT}`;

export function preview(overrides: Partial<InvitationPreview> = {}): InvitationPreview {
  return {
    origin: ORIGIN,
    fingerprint: FINGERPRINT,
    name: 'Os Amigos',
    joined: false,
    pinnedFingerprint: null,
    ...overrides,
  };
}

export interface TestServices extends Services {
  readonly bridge: FakeBridge;
  readonly sockets: FakeSockets;
  readonly clock: FakeClock;
  readonly media: FakeMedia;
  readonly network: FakeNetwork;
  readonly rooms: FakeRooms;
  /** Every watch room the voice session made, newest last. */
  readonly watchRooms: FakeWatchRooms;
  /** The sound cues played, none of them heard. */
  readonly cues: { readonly play: Mock<CuePort['play']> };
  /** Every HTTP request the connections make; none is answered unless a test says so. */
  readonly fetch: Mock<HttpFetch>;
}

export function testServices(locale: Locale = 'en', bridge = fakeBridge()): TestServices {
  const sockets = new FakeSockets();
  const clock = new FakeClock();
  const network = new FakeNetwork();
  const fetch = vi.fn<HttpFetch>(() => new Promise(() => {}));
  const ports: ConnectionPorts = {
    fetch,
    openSocket: sockets.open,
    clock,
    random: () => 0.5,
    signIn: bridge.servers.signIn,
    probe: bridge.servers.probe,
    network,
  };
  const settings = new SettingsClient(bridge.settings);
  const media = new FakeMedia();
  const rooms = new FakeRooms();
  const watchRooms = new FakeWatchRooms();
  const connections = new ServerConnections(ports);
  const pendingWork = new PendingWork();
  return {
    fetch,
    bridge,
    sockets,
    clock,
    network,
    rooms,
    watchRooms,
    connections,
    ...profileServices(connections, settings, { bridge, clock, pendingWork }),
    // A test's crop keeps the bytes: what they hold is the test's to choose.
    crop: vi.fn((bytes: Uint8Array) => Promise.resolve(bytes)),
    settings,
    appearance: new AppearanceClient(bridge, { themes: BUILT_IN_SUMMARIES, fonts: [] }),
    media,
    voice: new VoiceSession({
      createRoom: rooms.create,
      createWatchRoom: watchRooms.create,
      media,
      settings,
      capture: bridge.capture,
      clock,
      appSound: new FakeAppSound(),
    }),
    cues: { play: vi.fn<CuePort['play']>() },
    overlays: new Overlays(),
    outboxes: new OutboxRegistry(clock),
    drafts: new DraftStore(),
    uploads: new UploadRegistry(testUrls()),
    previews: new PreviewCache(connections, testUrls()),
    deletedMessages: new DeletedMessages(),
    recentReaction: new RecentReaction(),
    navigation: new Navigation(),
    notificationSettings: new NotificationSettingsClient(bridge.notifications),
    highlighting: inProcessHighlighting(),
    updates: new UpdatesClient(bridge.updates),
    pendingWork,
    systemLanguages: [locale],
  };
}

/** Object URLs a test can see: `blob:picture`, and which were revoked. */
export const testUrls = () => ({
  create: () => 'blob:picture',
  revoke: () => undefined,
});

/** The picture cache and profile sync over `connections`, as main.tsx builds them. */
export function profileServices(
  connections: ServerConnections,
  settings: SettingsClient,
  {
    bridge,
    clock,
    pendingWork,
  }: { bridge: FakeBridge; clock: FakeClock; pendingWork: PendingWork },
) {
  return {
    pictures: new PictureCache(connections, testUrls()),
    profileSync: new ProfileSync({
      connections,
      settings,
      clock,
      pendingWork,
      picture: (digest) => bridge.profile.picture(digest),
    }),
  };
}

/** Renders `ui` inside the providers, in `locale`. */
export function renderWith(
  ui: ReactElement,
  locale: Locale = 'en',
  services = testServices(locale),
) {
  const result = render(
    <ServicesContext value={services}>
      <I18nContext value={createTranslator(locale)}>{ui}</I18nContext>
    </ServicesContext>,
  );
  return { ...result, services };
}
