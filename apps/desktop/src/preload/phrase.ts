// The secure window's bridge (shared/phrase-window.ts, main/phrase/secure-window.ts): its
// look, the view to draw, and the person's replies. Nothing else; the main process
// answers this window alone, and this window can reach nothing of the app's.

import { contextBridge, ipcRenderer } from 'electron';

import {
  type PhraseView,
  type PhraseWindowApi,
  PhraseWindowChannel,
} from '../shared/phrase-window';

const listeners = new Set<(view: PhraseView) => void>();
ipcRenderer.on(PhraseWindowChannel.view, (_event, view: PhraseView) => {
  for (const listener of listeners) {
    listener(view);
  }
});

const api: PhraseWindowApi = {
  look: () => ipcRenderer.invoke(PhraseWindowChannel.look),
  onView: (listener) => {
    listeners.add(listener);
    ipcRenderer.send(PhraseWindowChannel.ready);
    return () => listeners.delete(listener);
  },
  reply: (reply) => ipcRenderer.invoke(PhraseWindowChannel.reply, reply),
};

contextBridge.exposeInMainWorld('phrase', api);
