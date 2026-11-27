// The share picker window's bridge (main/capture.ts): what to show, and the person's
// answer. Nothing else; the main process answers this window alone.

import { contextBridge, ipcRenderer } from 'electron';

import { type PickerApi, PickerChannel } from '../shared/capture';

const api: PickerApi = {
  request: () => ipcRenderer.invoke(PickerChannel.request),
  choose: (choice) => ipcRenderer.invoke(PickerChannel.choose, choice),
};

contextBridge.exposeInMainWorld('picker', api);
