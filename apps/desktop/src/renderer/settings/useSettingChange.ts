// A change to the settings from a section, and whether the last one failed, for its
// error message. The main process may refuse a change or fail to store it.

import { useState } from 'react';

import type { Settings, SettingsUpdate } from '../../shared/settings';
import { useServices } from '../app/services';
import { useSettings } from '../store/hooks';

export function useSettingChange() {
  const { settings } = useServices();
  const current = useSettings(settings);
  const [failed, setFailed] = useState(false);
  const change = (update: SettingsUpdate): Promise<Settings | undefined> =>
    settings.change(update).then(
      (stored) => {
        setFailed(false);
        return stored;
      },
      (error: unknown) => {
        console.error('Could not change the settings', error);
        setFailed(true);
        return undefined;
      },
    );
  return { settings: current, failed, change };
}
