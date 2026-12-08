// Settings > Voice & Video, in push-to-talk: how long the microphone stays open after the
// key is let go, from off to two seconds in steps of 50 ms.

import { useId } from 'react';

import { MAX_RELEASE_DELAY, RELEASE_DELAY_STEP } from '../../shared/settings';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { useSettingChange } from '../settings/useSettingChange';
import { Slider } from '../ui/controls';
import { Field, FieldError } from '../ui/fields';

/** The delay as a person reads it: "Off", or "250 ms". */
export function delayText(t: Translate, delay: number): string {
  return delay === 0 ? t('voice.input.delayOff') : t('voice.input.delayValue', { value: delay });
}

export function ReleaseDelay({ delay }: { delay: number }) {
  const { t } = useI18n();
  const { failed, change } = useSettingChange();
  const id = useId();
  const hint = useId();
  const text = delayText(t, delay);
  const choose = (releaseDelay: number) =>
    void change((current) => ({ voice: { ...current.voice, releaseDelay } }));
  return (
    <div className="user-settings__field" data-setting="releaseDelay">
      <div className="volume-dialog__row">
        <Field id={id} label={t('voice.input.delay')}>
          <Slider
            id={id}
            className="volume-dialog__slider"
            min={0}
            max={MAX_RELEASE_DELAY}
            step={RELEASE_DELAY_STEP}
            value={delay}
            aria-valuetext={text}
            aria-describedby={hint}
            onChange={({ target }) => choose(Number(target.value))}
          />
          <output htmlFor={id} className="volume-dialog__value">
            {text}
          </output>
        </Field>
      </div>
      <span id={hint} className="field-hint">
        {t('voice.input.delayHint')}
      </span>
      {failed ? <FieldError text={t('voice.input.failed')} /> : null}
    </div>
  );
}
