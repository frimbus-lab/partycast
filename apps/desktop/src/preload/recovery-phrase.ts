// `window.partycast.recoveryPhrase` (shared/recovery-phrase.ts): starting the phrase's
// flows, which open the secure window, and reading typed states. No word, key, commitment
// or snapshot ever comes through here.

import { ipcRenderer } from 'electron';

import {
  PhraseChannel,
  type PhraseProgress,
  type RecoveryPhraseApi,
} from '../shared/recovery-phrase';

const invoke = <T>(channel: string, ...args: unknown[]) =>
  ipcRenderer.invoke(channel, ...args) as Promise<T>;

const changeListeners = new Set<() => void>();
ipcRenderer.on(PhraseChannel.changed, () => {
  for (const listener of changeListeners) {
    listener();
  }
});

const progressListeners = new Set<(progress: PhraseProgress) => void>();
ipcRenderer.on(PhraseChannel.progress, (_event, progress: PhraseProgress) => {
  for (const listener of progressListeners) {
    listener(progress);
  }
});

export const recoveryPhrase: RecoveryPhraseApi = {
  status: () => invoke(PhraseChannel.status),
  create: () => invoke(PhraseChannel.create),
  recover: () => invoke(PhraseChannel.recover),
  check: () => invoke(PhraseChannel.check),
  remove: () => invoke(PhraseChannel.remove),
  confirmChange: () => invoke(PhraseChannel.confirmChange),
  declineChange: () => invoke(PhraseChannel.declineChange),
  approve: () => invoke(PhraseChannel.approve),
  cancelPending: () => invoke(PhraseChannel.cancelPending),
  dismissNudge: (nudge) => invoke(PhraseChannel.dismissNudge, nudge),
  updated: (origin) => invoke(PhraseChannel.updated, origin),
  onChange: (listener) => {
    changeListeners.add(listener);
    return () => changeListeners.delete(listener);
  },
  onProgress: (listener) => {
    progressListeners.add(listener);
    return () => progressListeners.delete(listener);
  },
};
