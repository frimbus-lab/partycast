// A change to the appearance settings from the Appearance section: the fields given
// replace those in the stored appearance, once earlier changes are stored, so changes
// in quick succession all count.

import type { AppearanceSettings } from '../../shared/settings';
import { useSettingChange } from '../settings/useSettingChange';

export function useAppearanceChange() {
  const { settings, failed, change } = useSettingChange();
  return {
    appearance: settings.appearance,
    failed,
    change: (patch: Partial<AppearanceSettings>) =>
      change((current) => ({ appearance: { ...current.appearance, ...patch } })),
  };
}
