import { BrowserWindow, dialog, type MessageBoxOptions } from 'electron';

import type { Locale } from '../shared/locale';
import {
  type DialogText,
  forgetText,
  joinText,
  leaveText,
  linkText,
} from './servers/confirmation-text';
import type { Confirmations } from './servers/confirmations';

/** Native confirmations in the app's language: drawn by the OS, out of the renderer's reach. */
export function nativeConfirmations(locale: () => Locale): Confirmations {
  return {
    join: (details) => confirm(joinText(locale(), details)),
    forget: (details) => confirm(forgetText(locale(), details)),
    leave: (details) => confirm(leaveText(locale(), details)),
  };
}

/** Asks before opening a link with an internationalized host (`links.ts`). */
export function confirmLink(locale: Locale, url: URL): Promise<boolean> {
  return confirm(linkText(locale, url));
}

/** Asks with `text`; the first button confirms, and Cancel is the default. */
async function confirm(text: DialogText) {
  const box: MessageBoxOptions = {
    message: text.message,
    detail: text.detail,
    buttons: [...text.buttons],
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
