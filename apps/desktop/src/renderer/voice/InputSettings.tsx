// Settings > Voice & Video: how the microphone opens in voice, by voice activity, while a
// key is held, or by voice activity except while the key is held; which key; and, in
// push-to-talk, how long the microphone stays open after it. A new key is captured from
// the next one pressed; Escape cancels, and Enter and Tab cannot be chosen. The key works
// while PartyCast is focused.

import { type KeyboardEvent, useId, useState } from 'react';

import { INPUT_MODES, type InputMode, isBindableKey } from '../../shared/settings';
import { useI18n } from '../i18n/context';
import { FieldError } from '../settings/FieldError';
import { useSettingChange } from '../settings/useSettingChange';
import { keyLabel } from './keys';
import { ReleaseDelay } from './ReleaseDelay';

export function InputSettings() {
  const { t } = useI18n();
  const { settings, failed, change } = useSettingChange();
  const name = useId();
  const { voice } = settings;
  const choose = (inputMode: InputMode) =>
    void change((current) => ({ voice: { ...current.voice, inputMode } }));
  return (
    <fieldset className="user-settings__fieldset" data-setting="inputMode">
      <legend className="field-label">{t('voice.input.mode')}</legend>
      {INPUT_MODES.map((mode) => (
        <label key={mode} className="user-settings__choice">
          <input
            type="radio"
            name={name}
            checked={voice.inputMode === mode}
            onChange={() => choose(mode)}
          />
          <span>
            {t(`voice.input.${mode}`)}
            <span className="field-hint">{t(`voice.input.${mode}Hint`)}</span>
          </span>
        </label>
      ))}
      {failed ? <FieldError text={t('voice.input.failed')} /> : null}
      {voice.inputMode === 'voiceActivity' ? null : (
        <KeyPicker code={voice.pushToTalkKey} mutes={voice.inputMode === 'pushToMute'} />
      )}
      {voice.inputMode === 'pushToTalk' ? <ReleaseDelay delay={voice.releaseDelay} /> : null}
    </fieldset>
  );
}

/** The key, named for what it does: talk in push-to-talk, or mute in push-to-mute. */
function KeyPicker({ code, mutes }: { code: string; mutes: boolean }) {
  const { t } = useI18n();
  const { failed, change } = useSettingChange();
  const label = useId();
  const choose = (pushToTalkKey: string) =>
    void change((current) => ({ voice: { ...current.voice, pushToTalkKey } }));
  const capture = useKeyCapture(choose);
  return (
    <div className="user-settings__field" data-setting="pushKey">
      <span id={label} className="field-label">
        {t(mutes ? 'voice.input.muteKey' : 'voice.input.key')}
      </span>
      <div className="button-row">
        <kbd className="user-settings__key">{keyLabel(t, code)}</kbd>
        <button
          type="button"
          className="button button--small"
          aria-describedby={label}
          data-key-capture={capture.capturing ? '' : undefined}
          {...capture.handlers}
        >
          {capture.capturing ? t('voice.input.press') : t('voice.input.change')}
        </button>
      </div>
      {failed ? <FieldError text={t('voice.input.failed')} /> : null}
    </div>
  );
}

/**
 * Captures the next key pressed on a button once it is clicked. Escape cancels; Tab moves
 * on, ending the capture; Enter is ignored. Push-to-talk ignores keys while it captures.
 */
function useKeyCapture(choose: (code: string) => void) {
  const [capturing, setCapturing] = useState(false);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!capturing || event.code === 'Tab') {
      return;
    }
    event.preventDefault();
    if (event.code === 'Enter' || event.code === 'NumpadEnter') {
      return;
    }
    setCapturing(false);
    if (event.key !== 'Escape' && isBindableKey(event.code)) {
      choose(event.code);
    }
  };
  const handlers = {
    onClick: () => setCapturing(true),
    onKeyDown,
    onBlur: () => setCapturing(false),
  };
  return { capturing, handlers };
}
