// The device identity, the servers it has joined and the person's devices, with their IPC
// handlers: everything that signs with this device's keys.

import { join } from 'node:path';

import { app, BrowserWindow, clipboard } from 'electron';

import { IpcChannel } from '../shared/api';
import type { LinkingState } from '../shared/device-linking';
import type { Locale } from '../shared/locale';
import { attachmentHandlers } from './attachments/electron';
import { deviceHandlers } from './devices/handlers';
import type { DeviceService } from './devices/service';
import { openDevices } from './devices/setup';
import { confirmComparison, confirmJoinRelay, confirmStepUp, nativeConfirmations } from './dialogs';
import { DeviceIdentity } from './identity';
import type { PairingLinks } from './linking/links';
import { openLinking } from './linking/setup';
import type { ProfileHandlers } from './profile/handlers';
import type { NetworkAllowlist } from './servers/allowlist';
import { serverHandlers } from './servers/handlers';
import type { InvitationInbox } from './servers/invitation-inbox';
import type { ServerService } from './servers/service';
import { openServers } from './servers/setup';
import type { SettingsStore } from './settings/store';

export interface StartServersOptions {
  readonly profile: string;
  readonly locale: () => Locale;
  readonly allowlist: NetworkAllowlist;
  readonly inbox: InvitationInbox;
  readonly pairingLinks: PairingLinks;
  readonly settings: Pick<SettingsStore, 'get' | 'changeWith'>;
  readonly profileHandlers: Pick<ProfileHandlers, 'setNickname' | 'setPicture' | 'picture'>;
}

export async function startServers(options: StartServersOptions) {
  const { profile, locale, allowlist, inbox } = options;
  const identity = await DeviceIdentity.load(join(profile, 'device-seed.json'));
  let devices: DeviceService | undefined;
  const servers = await openServers({
    profile,
    sign: identity.signAuth.bind(identity),
    allowlist,
    confirm: nativeConfirmations(locale),
    openedByUser: (link) => inbox.wasOpened(link),
    signedIn: (origin, token) => {
      devices?.learnKeyId(origin, token).catch((error: unknown) => {
        console.warn(`Could not learn this device's key id on ${origin}`, error);
      });
    },
  });
  const started = await startDevices({ profile, locale, identity, servers });
  devices = started.service;
  const handlers = serverHandlers(servers, inbox, clipboard);
  return {
    identity,
    servers: handlers,
    devices: deviceHandlers(devices),
    linking: startLinking(options, { devices: started, servers }),
    attachments: attachmentHandlers(() => handlers.list()),
  };
}

/** Linking, its native dialogs in the app's language, its progress sent to every window. */
function startLinking(
  options: StartServersOptions,
  started: { devices: Awaited<ReturnType<typeof startDevices>>; servers: ServerService },
) {
  const { locale } = options;
  return openLinking({
    ...started,
    settings: options.settings,
    profile: options.profileHandlers,
    links: options.pairingLinks,
    dialogs: {
      compare: (question, signal) => confirmComparison(locale(), question, signal),
      joinRelay: (question) => confirmJoinRelay(locale(), question),
    },
    changed: broadcastDevicesChanged,
    notify: broadcastLinking,
  });
}

/** The device service, its step-up dialog in the app's language, its queue running. */
async function startDevices(options: {
  profile: string;
  locale: () => Locale;
  identity: DeviceIdentity;
  servers: ServerService;
}) {
  const { profile, locale, identity, servers } = options;
  const opened = await openDevices({
    profile,
    identity: {
      siblings: identity.siblings,
      signAuth: identity.signAuth.bind(identity),
      proveStepUp: identity.proveStepUp.bind(identity),
    },
    registry: servers.registry,
    confirm: (question) => confirmStepUp(locale(), question),
    forget: (origin) => servers.remove(origin),
    changed: broadcastDevicesChanged,
  });
  app.on('will-quit', () => opened.queue.stop());
  return opened;
}

/** Tells every window the device list may have changed. */
function broadcastDevicesChanged(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(IpcChannel.devicesChanged);
  }
}

/** Tells every window how the running pairing stands. */
function broadcastLinking(state: LinkingState): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(IpcChannel.linkingChanged, state);
  }
}
