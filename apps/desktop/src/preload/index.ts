import { contextBridge, ipcRenderer } from 'electron';

import { type DesktopApi, type IdentityStatus, IpcChannel } from '../shared/api';

const invoke = <T>(channel: string, ...args: unknown[]) =>
  ipcRenderer.invoke(channel, ...args) as Promise<T>;

const takeInvitation = () => invoke<string | null>(IpcChannel.invitationTake);

/** Each notification takes the waiting invitation once and hands it to every listener. */
const invitationListeners = new Set<(link: string) => void>();
ipcRenderer.on(IpcChannel.invitationAvailable, () => {
  if (invitationListeners.size === 0) {
    return;
  }
  takeInvitation().then(
    (link) => {
      if (link !== null) {
        for (const listener of invitationListeners) {
          listener(link);
        }
      }
    },
    (error: unknown) => console.error('Could not take the invitation', error),
  );
});

const api: DesktopApi = {
  app: {
    setLocale: (locale) => invoke<void>(IpcChannel.appSetLocale, locale),
    openExternal: (url) => invoke<boolean>(IpcChannel.appOpenExternal, url),
  },
  identity: {
    status: () => invoke<IdentityStatus>(IpcChannel.identityStatus),
    memberPublicKey: (fingerprint) => invoke<string>(IpcChannel.memberPublicKey, fingerprint),
  },
  servers: {
    list: () => invoke(IpcChannel.serversList),
    inspect: (link) => invoke(IpcChannel.serversInspect, link),
    join: (link, nickname) => invoke(IpcChannel.serversJoin, link, nickname),
    signIn: (origin) => invoke(IpcChannel.serversSignIn, origin),
    forget: (origin) => invoke(IpcChannel.serversForget, origin),
    takeInvitation,
    onInvitation: (listener) => {
      invitationListeners.add(listener);
      return () => invitationListeners.delete(listener);
    },
  },
};

contextBridge.exposeInMainWorld('partycast', api);
