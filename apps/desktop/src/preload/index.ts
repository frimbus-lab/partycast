// The app's main window's bridge: `window.partycast`, built from the contract
// (shared/api.ts) by `pageApi`, which gives every call and event its channel. The main
// process checks every argument; this only asks and listens.

import { contextBridge, ipcRenderer } from 'electron';

import { contract } from '../shared/api';
import { APP_AUDIO_PORT_MESSAGE } from '../shared/app-audio';
import { pageApi } from '../shared/bridge-page';

// The port an application's sound arrives on goes to the page, which hands it to its
// AudioWorklet; the context bridge cannot carry ports (ADR 0027).
/** The page's window, which this script's Node.js typings leave out. */
const page = globalThis as unknown as {
  postMessage(message: unknown, targetOrigin: string, transfer: readonly unknown[]): void;
  readonly location: { readonly origin: string };
};
ipcRenderer.on(APP_AUDIO_PORT_MESSAGE, (event) => {
  const [port] = event.ports;
  if (port) {
    page.postMessage(APP_AUDIO_PORT_MESSAGE, page.location.origin, [port]);
  }
});

contextBridge.exposeInMainWorld('partycast', pageApi(contract, ipcRenderer));
