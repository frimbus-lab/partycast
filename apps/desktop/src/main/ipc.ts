import { type IpcMainInvokeEvent, ipcMain } from 'electron';

import { type IdentityStatus, IpcChannel } from '../shared/api';
import type { DeviceIdentity } from './identity';
import { originOf } from './security';

/** Answers renderer requests, but only from frames loaded from `trustedOrigin`. */
export function registerIpc(identity: DeviceIdentity, trustedOrigin: string): void {
  const assertTrusted = (event: IpcMainInvokeEvent) => {
    const url = event.senderFrame?.url;
    if (!url || originOf(url) !== trustedOrigin) {
      throw new Error('IPC from an untrusted frame');
    }
  };

  ipcMain.handle(IpcChannel.identityStatus, (event): IdentityStatus => {
    assertTrusted(event);
    return { protection: identity.protection };
  });

  ipcMain.handle(IpcChannel.memberPublicKey, (event, fingerprint: unknown): string => {
    assertTrusted(event);
    if (typeof fingerprint !== 'string') {
      throw new TypeError('Fingerprint must be a string');
    }
    return identity.memberPublicKey(fingerprint);
  });
}
