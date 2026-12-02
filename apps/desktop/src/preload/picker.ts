// The share picker window's bridge (main/capture.ts): what to show, the person's answer,
// choosing again after a failure, and how the share started from the choice goes
// (ADR 0036). Nothing else; the main process answers this window alone.

import { contextBridge, ipcRenderer } from 'electron';

import { type PickerApi, PickerChannel } from '../shared/capture';
import { isPickerProgress, type PickerProgress } from '../shared/share-progress';

const progressListeners = new Set<(progress: PickerProgress) => void>();
ipcRenderer.on(PickerChannel.progress, (_event, progress: unknown) => {
  if (isPickerProgress(progress)) {
    for (const listener of progressListeners) {
      listener(progress);
    }
  }
});

const api: PickerApi = {
  request: () => ipcRenderer.invoke(PickerChannel.request),
  choose: (choice) => ipcRenderer.invoke(PickerChannel.choose, choice),
  again: () => ipcRenderer.invoke(PickerChannel.again),
  onProgress: (listener) => {
    progressListeners.add(listener);
    return () => progressListeners.delete(listener);
  },
};

contextBridge.exposeInMainWorld('picker', api);
