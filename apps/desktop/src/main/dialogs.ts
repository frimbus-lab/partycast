import { BrowserWindow, dialog, type MessageBoxOptions } from 'electron';

import type { Confirmations } from './servers/confirmations';

/** Native confirmations: drawn by the operating system, out of the renderer's reach. */
export const nativeConfirmations: Confirmations = {
  join: ({ name, origin, fingerprint }) =>
    confirm({
      message: `Join ${name}?`,
      detail: `Server: ${origin}\nFingerprint: ${fingerprint}\n\nJoin only communities you trust. PartyCast will remember this server's fingerprint and refuse a server that does not match it.`,
      buttons: ['Join', 'Cancel'],
    }),
  forget: ({ name, origin, fingerprint }) =>
    confirm({
      message: `Forget ${name}?`,
      detail: `Server: ${origin}\nFingerprint: ${fingerprint}\n\nPartyCast will stop trusting this fingerprint. To return, you will need a new invitation. Your membership on the server is not removed.`,
      buttons: ['Forget', 'Cancel'],
    }),
};

/** Asks with `options`; the first button confirms, and Cancel is the default. */
async function confirm(options: Pick<MessageBoxOptions, 'message' | 'detail' | 'buttons'>) {
  const box: MessageBoxOptions = {
    ...options,
    type: 'question',
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const [window] = BrowserWindow.getAllWindows();
  const { response } = window
    ? await dialog.showMessageBox(window, box)
    : await dialog.showMessageBox(box);
  return response === 0;
}
