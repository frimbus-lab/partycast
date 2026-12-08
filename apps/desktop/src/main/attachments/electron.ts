// The ports `save.ts` needs, from Electron: the joined servers, the system's save dialog
// in the Downloads folder, and `net.fetch` on the app's own session, so a download goes
// through the network allowlist like every other request.

import { join } from 'node:path';

import { app, BrowserWindow, dialog, net } from 'electron';

import type { contract } from '../../shared/api';
import type { HandlersOf } from '../../shared/bridge-contract';
import { saveAttachment } from './save';

export type AttachmentHandlers = ReturnType<typeof attachmentHandlers>;

export function attachmentHandlers(joined: () => readonly { origin: string }[]) {
  return {
    save: (request) =>
      saveAttachment(request, {
        joined: (origin) => joined().some((server) => server.origin === origin),
        choosePath,
        fetch: (url, init) => net.fetch(url, init),
      }),
  } satisfies HandlersOf<(typeof contract)['attachments']>;
}

async function choosePath(name: string): Promise<string | undefined> {
  const options = { defaultPath: join(app.getPath('downloads'), name) };
  const [window] = BrowserWindow.getAllWindows();
  const chosen = window
    ? await dialog.showSaveDialog(window, options)
    : await dialog.showSaveDialog(options);
  return chosen.canceled ? undefined : chosen.filePath;
}
