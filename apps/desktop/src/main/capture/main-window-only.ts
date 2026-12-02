// The calls about a share that only the app's main window may make: it started the share,
// and it hears the application's sound (ADR 0027, 0036). Any other window, even one on
// the app's own origin such as the picker or the updater, gets the answer for nothing.

import type { WebContents } from 'electron';

import type { PickResult } from '../../shared/capture';
import type { ShareSettled } from '../../shared/share-progress';
import type { AppAudioService } from '../app-audio/service';
import type { ScreenPicker } from './picker';

type MainContents = () => WebContents | undefined;

/** How a share went, taken from the main window alone. */
export function settledByMainWindow(picker: Pick<ScreenPicker, 'settled'>, main: MainContents) {
  return (sender: WebContents, result: ShareSettled): Promise<PickResult | null> =>
    sender === main() ? picker.settled(result) : Promise.resolve(null);
}

/** The application sound's IPC, answered for the main window alone, which hears its sound. */
export function appAudioByMainWindow(
  appAudio: Pick<AppAudioService, 'open' | 'close'>,
  main: MainContents,
) {
  const own = (sender: WebContents) => sender === main();
  return {
    open: (sender: WebContents) =>
      own(sender) ? appAudio.open() : ({ ok: false, reason: 'notChosen' } as const),
    close: (sender: WebContents) => (own(sender) ? appAudio.close() : undefined),
  };
}
