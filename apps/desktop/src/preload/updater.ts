// The updater window's bridge (main/updates/window.ts): the status to show, and its
// changes. Nothing else; the main process answers this window alone.

import { contextBridge, ipcRenderer } from 'electron';

import { type UpdaterWindowApi, UpdaterWindowChannel } from '../shared/updater-window';
import type { UpdateStatus } from '../shared/updates';

const listeners = new Set<(status: UpdateStatus) => void>();
ipcRenderer.on(UpdaterWindowChannel.status, (_event, status: UpdateStatus) => {
  for (const listener of listeners) {
    listener(status);
  }
});

const api: UpdaterWindowApi = {
  request: () => ipcRenderer.invoke(UpdaterWindowChannel.request),
  skip: () => ipcRenderer.invoke(UpdaterWindowChannel.skip),
  onStatus: (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

contextBridge.exposeInMainWorld('updater', api);
