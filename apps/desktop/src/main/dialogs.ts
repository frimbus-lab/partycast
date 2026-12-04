import { BrowserWindow, dialog, type MessageBoxOptions } from 'electron';

import type { Locale } from '../shared/locale';
import type { StepUpQuestion } from './devices/step-up';
import { stepUpText } from './devices/step-up-text';
import type { ComparisonQuestion } from './linking/comparison';
import { comparisonText, type JoinRelayQuestion, joinRelayText } from './linking/text';
import {
  type DialogText,
  forgetText,
  joinText,
  leaveText,
  linkText,
  reachText,
} from './servers/confirmation-text';
import type { Confirmations } from './servers/confirmations';

/** Native confirmations in the app's language: drawn by the OS, out of the renderer's reach. */
export function nativeConfirmations(locale: () => Locale): Confirmations {
  return {
    join: (details) => confirm(joinText(locale(), details)),
    forget: (details) => confirm(forgetText(locale(), details)),
    leave: (details) => confirm(leaveText(locale(), details)),
    reach: (details) => confirm(reachText(locale(), details)),
  };
}

/** Asks before opening a link with an internationalized host (`links.ts`). */
export function confirmLink(locale: Locale, url: URL): Promise<boolean> {
  return confirm(linkText(locale, url));
}

/** Asks before a step-up proof is signed (`devices/step-up.ts`). */
export function confirmStepUp(locale: Locale, question: StepUpQuestion): Promise<boolean> {
  return confirm(stepUpText(locale, question));
}

/** Asks whether both devices show the same digits (`linking/comparison.ts`). */
export function confirmComparison(
  locale: Locale,
  question: ComparisonQuestion,
  signal: AbortSignal,
): Promise<boolean> {
  return confirm(comparisonText(locale, question), signal);
}

/** Asks before a new device connects to the relay a typed code names (`linking/guest.ts`). */
export function confirmJoinRelay(locale: Locale, question: JoinRelayQuestion): Promise<boolean> {
  return confirm(joinRelayText(locale, question));
}

/** Asks with `text`, worded elsewhere (e.g. `recovery/text.ts`); the first button confirms. */
export function confirmText(text: DialogText): Promise<boolean> {
  return confirm(text);
}

/**
 * Asks with `text`; the first button confirms, and Cancel is the default. Aborting
 * `signal` closes the box, which then answers Cancel.
 */
async function confirm(text: DialogText, signal?: AbortSignal) {
  const box: MessageBoxOptions = {
    ...(signal ? { signal } : {}),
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
