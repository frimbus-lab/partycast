// Settings > Voice & Video: the sounds voice plays when people join and leave and when the
// microphone mutes, on or off, and how loud.

import { useId } from 'react';

import { MAX_SOUND_VOLUME } from '../../shared/settings';
import { useI18n } from '../i18n/context';
import { FieldError } from '../settings/FieldError';
import { useSettingChange } from '../settings/useSettingChange';
import { Slider, Switch } from '../ui/controls';

export function SoundSettings() {
  const { t } = useI18n();
  const { settings, failed, change } = useSettingChange();
  const volumeId = useId();
  const switchId = useId();
  const { sounds, soundVolume } = settings.voice;
  const set = (voice: Partial<typeof settings.voice>) =>
    void change((current) => ({ voice: { ...current.voice, ...voice } }));
  return (
    <fieldset className="user-settings__fieldset">
      <legend className="field-label">{t('voice.sounds.title')}</legend>
      <label className="user-settings__choice" htmlFor={switchId}>
        <Switch id={switchId} checked={sounds} onChange={() => set({ sounds: !sounds })} />
        <span>
          {t('voice.sounds.on')}
          <span className="field-hint">{t('voice.sounds.hint')}</span>
        </span>
      </label>
      <div className="volume-dialog__row">
        <label htmlFor={volumeId} className="field-label">
          {t('voice.sounds.volume')}
        </label>
        <Slider
          id={volumeId}
          className="volume-dialog__slider"
          min={0}
          max={MAX_SOUND_VOLUME}
          step={5}
          value={soundVolume}
          disabled={!sounds}
          aria-valuetext={t('voice.volume.value', { value: soundVolume })}
          onChange={({ target }) => set({ soundVolume: Number(target.value) })}
        />
        <output htmlFor={volumeId} className="volume-dialog__value">
          {t('voice.volume.value', { value: soundVolume })}
        </output>
      </div>
      {failed ? <FieldError text={t('voice.sounds.failed')} /> : null}
    </fieldset>
  );
}
