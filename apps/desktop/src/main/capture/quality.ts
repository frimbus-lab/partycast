// The stream quality chosen last (ADR 0019), kept in this device's settings by the main
// process when a share is chosen. The settings take a change only once it is written,
// two syncs later, so until then the choice is kept here: a picker opened right after
// Go live still starts at what the person just chose.

import type { ShareQuality } from '../../shared/capture';
import type { SettingsStore } from '../settings/store';
import type { PickerPorts } from './picker';

export function shareQualityIn(
  settings: Pick<SettingsStore, 'get' | 'changeWith'>,
): PickerPorts['quality'] {
  /** The quality chosen whose write has not landed yet. */
  let writing: ShareQuality | undefined;
  return {
    last: () => writing ?? settings.get().voice.shareQuality,
    remember: (shareQuality) => {
      writing = shareQuality;
      settings
        .changeWith(({ voice }) => ({ voice: { ...voice, shareQuality } }))
        .catch((error: unknown) => console.error('Could not keep the stream quality', error))
        .finally(() => {
          if (writing === shareQuality) {
            writing = undefined;
          }
        });
    },
  };
}
