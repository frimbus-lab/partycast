// Renders UI with the services and translator App would provide, around test doubles.

import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { vi } from 'vitest';

import type { InvitationPreview } from '../../shared/servers';
import { Overlays } from '../app/overlays';
import { type Services, ServicesContext } from '../app/services';
import { AppearanceClient } from '../appearance/appearance-client';
import { DraftStore } from '../chat/drafts';
import { OutboxRegistry } from '../chat/outboxes';
import type { ConnectionPorts, HttpFetch } from '../connection/ports';
import { I18nContext } from '../i18n/context';
import { createTranslator, type Locale } from '../i18n/translate';
import { Navigation } from '../navigation/navigation';
import { NotificationSettingsClient } from '../notifications/settings-client';
import { SettingsClient } from '../settings/settings-client';
import { ServerConnections } from '../store/server-connections';
import { BUILT_IN_SUMMARIES, type FakeBridge, fakeBridge } from './bridge';
import { FakeClock } from './clock';
import { inProcessHighlighting } from './highlighting';
import { FakeMedia } from './media';
import { FakeNetwork } from './network';
import { FakeSockets } from './sockets';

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
}

export function testServices(locale: Locale = 'en', bridge = fakeBridge()): TestServices {
  const sockets = new FakeSockets();
  const clock = new FakeClock();
  const network = new FakeNetwork();
  const ports: ConnectionPorts = {
    fetch: vi.fn<HttpFetch>(() => new Promise(() => {})),
    openSocket: sockets.open,
    clock,
    random: () => 0.5,
    signIn: bridge.servers.signIn,
    probe: bridge.servers.probe,
    network,
  };
  return {
    bridge,
    sockets,
    clock,
    network,
    connections: new ServerConnections(ports),
    settings: new SettingsClient(bridge.settings),
    appearance: new AppearanceClient(bridge, { themes: BUILT_IN_SUMMARIES, fonts: [] }),
    media: new FakeMedia(),
    overlays: new Overlays(),
    outboxes: new OutboxRegistry(clock),
    drafts: new DraftStore(),
    navigation: new Navigation(),
    notificationSettings: new NotificationSettingsClient(bridge.notifications),
    highlighting: inProcessHighlighting(),
    systemLanguages: [locale],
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
