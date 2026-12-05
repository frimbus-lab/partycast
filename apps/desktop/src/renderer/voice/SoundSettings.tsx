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
  const { sounds, soundVolume } = settings.voice;
  const set = (voice: Partial<typeof settings.voice>) =>
    void change((current) => ({ voice: { ...current.voice, ...voice } }));
  return (
    <fieldset className="user-settings__fieldset">
      <legend className="field-label">{t('voice.sounds.title')}</legend>
      <SoundSwitch on={sounds} toggle={() => set({ sounds: !sounds })} />
      <SoundVolume
        volume={{ value: soundVolume, enabled: sounds }}
        change={(value) => set({ soundVolume: value })}
      />
      {failed ? <FieldError text={t('voice.sounds.failed')} /> : null}
    </fieldset>
  );
}

function SoundSwitch({ on, toggle }: { on: boolean; toggle: () => void }) {
  const { t } = useI18n();
  const id = useId();
  return (
    <label className="user-settings__choice" htmlFor={id} data-setting="sounds">
      <Switch id={id} checked={on} onChange={toggle} />
      <span>
        {t('voice.sounds.on')}
        <span className="field-hint">{t('voice.sounds.hint')}</span>
      </span>
    </label>
  );
}

interface SoundVolumeProps {
  readonly volume: { readonly value: number; readonly enabled: boolean };
  readonly change: (value: number) => void;
}

function SoundVolume({ volume, change }: SoundVolumeProps) {
  const { t } = useI18n();
  const id = useId();
  const text = t('voice.volume.value', { value: volume.value });
  return (
    <div className="volume-dialog__row" data-setting="soundVolume">
      <label htmlFor={id} className="field-label">
        {t('voice.sounds.volume')}
      </label>
      <Slider
        id={id}
        className="volume-dialog__slider"
        min={0}
        max={MAX_SOUND_VOLUME}
        step={5}
        value={volume.value}
        disabled={!volume.enabled}
        aria-valuetext={text}
        onChange={({ target }) => change(Number(target.value))}
      />
      <output htmlFor={id} className="volume-dialog__value">
        {text}
      </output>
    </div>
  );
}
