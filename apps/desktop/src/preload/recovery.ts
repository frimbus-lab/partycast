// `window.partycast.recovery` (shared/recovery.ts): recovering a membership with a recovery
// link. The main process keeps each link's code and hands this page a handle; this only
// asks and listens.

import { ipcRenderer } from 'electron';

import { IpcChannel } from '../shared/api';
import type { RecoveryApi } from '../shared/recovery';

const invoke = <T>(channel: string, ...args: unknown[]) =>
  ipcRenderer.invoke(channel, ...args) as Promise<T>;

const take = () => invoke<string | null>(IpcChannel.recoveryTake);

/** Each notification takes the waiting link's handle once and hands it to every listener. */
const listeners = new Set<(handle: string) => void>();
ipcRenderer.on(IpcChannel.recoveryAvailable, () => {
  if (listeners.size === 0) {
    return;
  }
  take().then(
    (handle) => {
      if (handle !== null) {
        for (const listener of listeners) {
          listener(handle);
        }
      }
    },
    (error: unknown) => console.error('Could not take the recovery link', error),
  );
});

export const recovery: RecoveryApi = {
  open: (link) => invoke(IpcChannel.recoveryOpen, link),
  take,
  onLink: (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  inspect: (handle) => invoke(IpcChannel.recoveryInspect, handle),
  redeem: (handle, label) => invoke(IpcChannel.recoveryRedeem, handle, label),
  discard: (handle) => invoke(IpcChannel.recoveryDiscard, handle),
  copyLink: (origin, link) => invoke(IpcChannel.recoveryCopyLink, origin, link),
};
