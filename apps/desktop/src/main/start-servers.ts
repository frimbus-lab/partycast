// The device identity, the servers it has joined and the person's devices, with their IPC
// handlers: everything that signs with this device's keys.

import { join } from 'node:path';

import { app, BrowserWindow, clipboard } from 'electron';

import { IpcChannel } from '../shared/api';
import type { Locale } from '../shared/locale';
import { attachmentHandlers } from './attachments/electron';
import { deviceHandlers } from './devices/handlers';
import type { DeviceService } from './devices/service';
import { openDevices } from './devices/setup';
import { confirmStepUp, nativeConfirmations } from './dialogs';
import { DeviceIdentity } from './identity';
import type { NetworkAllowlist } from './servers/allowlist';
import { serverHandlers } from './servers/handlers';
import type { InvitationInbox } from './servers/invitation-inbox';
import type { ServerService } from './servers/service';
import { openServers } from './servers/setup';

export interface StartServersOptions {
  readonly profile: string;
  readonly locale: () => Locale;
  readonly allowlist: NetworkAllowlist;
  readonly inbox: InvitationInbox;
}

export async function startServers({ profile, locale, allowlist, inbox }: StartServersOptions) {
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
  devices = await startDevices({ profile, locale, identity, servers });
  const handlers = serverHandlers(servers, inbox, clipboard);
  return {
    identity,
    servers: handlers,
    devices: deviceHandlers(devices),
    attachments: attachmentHandlers(() => handlers.list()),
  };
}

/** The device service, its step-up dialog in the app's language, its queue running. */
async function startDevices(options: {
  profile: string;
  locale: () => Locale;
  identity: DeviceIdentity;
  servers: ServerService;
}): Promise<DeviceService> {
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
  return opened.service;
}

/** Tells every window the device list may have changed. */
function broadcastDevicesChanged(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(IpcChannel.devicesChanged);
  }
}
