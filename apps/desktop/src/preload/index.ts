import { contextBridge, ipcRenderer } from 'electron';

import { type DesktopApi, type IdentityStatus, IpcChannel } from '../shared/api';

const api: DesktopApi = {
  identity: {
    status: () => ipcRenderer.invoke(IpcChannel.identityStatus) as Promise<IdentityStatus>,
    memberPublicKey: (fingerprint) =>
      ipcRenderer.invoke(IpcChannel.memberPublicKey, fingerprint) as Promise<string>,
  },
};

contextBridge.exposeInMainWorld('partycast', api);
