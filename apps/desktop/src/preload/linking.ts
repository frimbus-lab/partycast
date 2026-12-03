// `window.partycast.linking` (shared/device-linking.ts): linking a device through a
// pairing relay. The main process runs the pairing and its dialogs; this only asks and
// listens.

import { ipcRenderer } from 'electron';

import { IpcChannel } from '../shared/api';
import type { DeviceLinkingApi, LinkingState } from '../shared/device-linking';

const invoke = <T>(channel: string, ...args: unknown[]) =>
  ipcRenderer.invoke(channel, ...args) as Promise<T>;

const takeLink = () => invoke<string | null>(IpcChannel.linkingTakeLink);

const stateListeners = new Set<(state: LinkingState) => void>();
ipcRenderer.on(IpcChannel.linkingChanged, (_event, state: LinkingState) => {
  for (const listener of stateListeners) {
    listener(state);
  }
});

/** Each notification takes the waiting pairing link once and hands it to every listener. */
const linkListeners = new Set<(link: string) => void>();
ipcRenderer.on(IpcChannel.linkingLinkAvailable, () => {
  if (linkListeners.size === 0) {
    return;
  }
  takeLink().then(
    (link) => {
      if (link !== null) {
        for (const listener of linkListeners) {
          listener(link);
        }
      }
    },
    (error: unknown) => console.error('Could not take the pairing link', error),
  );
});

export const linking: DeviceLinkingApi = {
  start: () => invoke(IpcChannel.linkingStart),
  join: (code, label) => invoke(IpcChannel.linkingJoin, code, label),
  cancel: () => invoke(IpcChannel.linkingCancel),
  state: () => invoke(IpcChannel.linkingState),
  onChange: (listener) => {
    stateListeners.add(listener);
    return () => stateListeners.delete(listener);
  },
  retry: (origin) => invoke(IpcChannel.linkingRetry, origin),
  takeLink,
  onLink: (listener) => {
    linkListeners.add(listener);
    return () => linkListeners.delete(listener);
  },
};
