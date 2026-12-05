// Window settings (ADR 0014): whether closing the window keeps PartyCast running in the
// system tray. Opening at sign-in is left out: Electron offers it on Windows and macOS
// only, not Linux.

import { useI18n } from '../i18n/context';
import { FieldError } from '../settings/FieldError';
import { useSettingChange } from '../settings/useSettingChange';
import { Switch } from '../ui/controls';

export function WindowSection() {
  const { t } = useI18n();
  const { settings, failed, change } = useSettingChange();
  return (
    <div className="user-settings__field" data-setting="closeToTray">
      <label className="setting-toggle" htmlFor="settings-close-to-tray">
        <Switch
          id="settings-close-to-tray"
          checked={settings.window.closeToTray}
          aria-describedby="settings-close-to-tray-hint"
          onChange={({ target }) => change({ window: { closeToTray: target.checked } })}
        />
        {t('updates.window.closeToTray')}
      </label>
      <p id="settings-close-to-tray-hint" className="field-hint">
        {t('updates.window.closeToTrayHint')}
      </p>
      {failed ? <FieldError text={t('updates.failed')} /> : null}
    </div>
  );
}
