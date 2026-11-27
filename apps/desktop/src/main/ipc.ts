import type { ClientStatus } from '@partycast/protocol';
import { type IpcMainInvokeEvent, ipcMain } from 'electron';

import { type IdentityStatus, IpcChannel } from '../shared/api';
import { isLocale, type Locale } from '../shared/locale';
import type { DeviceIdentity } from './identity';
import { type LinkPorts, openExternalLink } from './links';
import type { NotificationHandlers } from './notifications/handlers';
import { originOf } from './policy';
import type { ServerHandlers } from './servers/handlers';

export interface IpcServices {
  readonly identity: DeviceIdentity;
  readonly servers: ServerHandlers;
  /** Called with each language the renderer switches to. */
  readonly setLocale: (locale: Locale) => void;
  /** The system browser and the question asked before opening some links. */
  readonly links: LinkPorts;
  /** The presence status the idle monitor reports now. */
  readonly presence: () => ClientStatus;
  readonly notifications: NotificationHandlers;
}

type Handle = (channel: string, handler: (...args: unknown[]) => unknown) => void;

/** Answers renderer requests, but only from frames loaded from `trustedOrigin`. */
export function registerIpc(services: IpcServices, trustedOrigin: string): void {
  const { identity, servers, setLocale } = services;
  const handle: Handle = (channel, handler) => {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      assertTrusted(event, trustedOrigin);
      return handler(...args);
    });
  };
  registerAppIpc(handle, services);
  registerNotificationIpc(handle, services.notifications);

  handle(IpcChannel.appSetLocale, (locale) => {
    if (!isLocale(locale)) {
      throw new TypeError('Unknown locale');
    }
    setLocale(locale);
  });
  handle(IpcChannel.identityStatus, (): IdentityStatus => ({ protection: identity.protection }));
  handle(IpcChannel.memberPublicKey, (fingerprint) => {
    if (typeof fingerprint !== 'string') {
      throw new TypeError('Fingerprint must be a string');
    }
    return identity.memberPublicKey(fingerprint);
  });
  registerServerIpc(handle, servers);
}

/** Joined servers and invitations, each argument checked by the handlers. */
function registerServerIpc(handle: Handle, servers: ServerHandlers): void {
  handle(IpcChannel.serversList, () => servers.list());
  handle(IpcChannel.serversInspect, (link) => servers.inspect(link));
  handle(IpcChannel.serversJoin, (link, nickname) => servers.join(link, nickname));
  handle(IpcChannel.serversSignIn, (origin) => servers.signIn(origin));
  handle(IpcChannel.serversProbe, (origin) => servers.probe(origin));
  handle(IpcChannel.serversForget, (origin) => servers.forget(origin));
  handle(IpcChannel.invitationTake, () => servers.takeInvitation());
  handle(IpcChannel.serversCopyInvitation, (origin, link) =>
    servers.copyInvitationLink(origin, link),
  );
}

/** Links from messages, and this device's presence. */
function registerAppIpc(handle: Handle, { links, presence }: IpcServices): void {
  handle(IpcChannel.appOpenExternal, (url) => openExternalLink(url, links));
  handle(IpcChannel.presenceStatus, () => presence());
}

/** Notification settings, requests and the badge, each argument checked by the handlers. */
function registerNotificationIpc(handle: Handle, notifications: NotificationHandlers): void {
  handle(IpcChannel.notificationsSettings, () => notifications.settings());
  handle(IpcChannel.notificationsUpdate, (change) => notifications.update(change));
  handle(IpcChannel.notificationsShow, (request) => notifications.show(request));
  handle(IpcChannel.notificationsBadge, (count) => notifications.setBadge(count));
}

function assertTrusted(event: IpcMainInvokeEvent, trustedOrigin: string): void {
  const url = event.senderFrame?.url;
  if (!url || originOf(url) !== trustedOrigin) {
    throw new Error('IPC from an untrusted frame');
  }
}
