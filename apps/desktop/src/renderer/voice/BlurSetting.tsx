// Settings > Voice & Video, under the camera: background blur, on or off (ADR 0037). The
// camera's menu in the voice view's dock changes the same setting.

import { useId } from 'react';

import { useI18n } from '../i18n/context';
import { FieldError } from '../settings/FieldError';
import { useSettingChange } from '../settings/useSettingChange';
import { Switch } from '../ui/controls';

export function BlurSetting() {
  const { t } = useI18n();
  const id = useId();
  const { settings, failed, change } = useSettingChange();
  const toggle = () =>
    void change(({ voice }) => ({ voice: { ...voice, cameraBlur: !voice.cameraBlur } }));
  return (
    <div className="user-settings__field">
      <label className="user-settings__choice" htmlFor={id} data-setting="cameraBlur">
        <Switch id={id} checked={settings.voice.cameraBlur} onChange={toggle} />
        <span>
          {t('voice.blur.on')}
          <span className="field-hint">{t('voice.blur.hint')}</span>
        </span>
      </label>
      {failed ? <FieldError text={t('voice.blur.failed')} /> : null}
    </div>
  );
}
