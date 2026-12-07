// What guests receive, said plainly before anything is created and while the link lives:
// the picture and its quality, the share's sound, and the microphone, with the switches
// that change them. The whole computer's sound says what it carries, the voice call
// included (ADR 0027), and is off until the member turns it on.

import { type ReactNode, useId } from 'react';

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import type { Translate } from '../../i18n/types';
import { Switch } from '../../ui/controls';
import type { ShareView } from '../shares';
import type { WatchChoices as Choices } from './watch-link-view';

export interface WatchChoicesOptions {
  readonly share: ShareView;
  readonly choices: Choices;
  /** The member may not speak in voice, or the link's token does not let the microphone in. */
  readonly noMicrophone: boolean;
  /** While the link lives: its quality is fixed, the rest still changes. */
  readonly live: boolean;
  readonly disabled: boolean;
}

export function WatchChoices({ options }: { options: WatchChoicesOptions }) {
  const { t } = useI18n();
  const { share, choices } = options;
  const hearsComputer = share.audio === 'system' && choices.computerSound;
  return (
    <section className="watch-choices" aria-label={t('watchLink.receive')}>
      <h3 className="watch-choices__title">{t('watchLink.receive')}</h3>
      <ul className="watch-choices__list">
        <PictureChoice options={options} />
        <SoundChoice options={options} />
        <MicrophoneChoice options={options} />
      </ul>
      <p className="watch-choices__never">
        {t(hearsComputer ? 'watchLink.neverSeen' : 'watchLink.never')}
      </p>
    </section>
  );
}

function PictureChoice({ options }: { options: WatchChoicesOptions }) {
  const { t } = useI18n();
  const { choices, live, disabled } = options;
  const picture = t(choices.fullQuality ? 'watchLink.picture.full' : 'watchLink.picture.modest');
  return (
    <li>
      <p className="watch-choices__fixed">{picture}</p>
      {live ? null : (
        <ChoiceSwitch
          choice={{
            label: t('watchLink.fullQuality'),
            hint: t('watchLink.fullQualityHint'),
            checked: choices.fullQuality,
            disabled,
            change: (fullQuality) => ({ fullQuality }),
          }}
        />
      )}
    </li>
  );
}

function SoundChoice({ options }: { options: WatchChoicesOptions }) {
  const { t } = useI18n();
  const choice = soundSwitch(t, options);
  return (
    <li>
      {choice ? (
        <ChoiceSwitch choice={choice} />
      ) : (
        <p className="watch-choices__fixed">{t('watchLink.sound.none')}</p>
      )}
    </li>
  );
}

/** The switch for the share's sound: one application's, the whole computer's, or none. */
function soundSwitch(t: Translate, options: WatchChoicesOptions): ChoiceSwitchProps | undefined {
  const { share, choices, disabled, live } = options;
  if (share.audio === 'app') {
    return {
      label: t('watchLink.sound.app', { app: share.app ?? '' }),
      hint: t('watchLink.sound.appHint'),
      checked: choices.appSound,
      disabled,
      change: (appSound) => ({ appSound }),
      live,
    };
  }
  if (share.audio !== 'system') {
    return undefined;
  }
  return {
    label: t('watchLink.sound.computer'),
    hint: t('watchLink.sound.computerHint'),
    warning: true,
    checked: choices.computerSound,
    disabled,
    change: (computerSound) => ({ computerSound }),
  };
}

function MicrophoneChoice({ options }: { options: WatchChoicesOptions }) {
  const { t } = useI18n();
  const { choices, noMicrophone, disabled } = options;
  return (
    <li>
      {noMicrophone ? (
        <p className="watch-choices__fixed">{t('watchLink.listenOnly')}</p>
      ) : (
        <ChoiceSwitch
          choice={{
            label: t('watchLink.microphone'),
            hint: t('watchLink.microphoneHint'),
            checked: choices.microphone,
            disabled,
            change: (microphone) => ({ microphone }),
            live: options.live,
          }}
        />
      )}
    </li>
  );
}

interface ChoiceSwitchProps {
  readonly label: string;
  readonly hint: ReactNode;
  readonly checked: boolean;
  readonly disabled: boolean;
  /** The hint warns: what the switch lets through is more than it seems. Always shown. */
  readonly warning?: boolean;
  /** While the link lives, only a warning is shown, so Stop stays in view. */
  readonly live?: boolean;
  change(checked: boolean): Partial<Choices>;
}

/** One switch, its label, and what it means, read with it. */
function ChoiceSwitch({ choice }: { choice: ChoiceSwitchProps }) {
  const { label, hint, checked, disabled, warning, change, live } = choice;
  const shown = warning || !live;
  const { voice } = useServices();
  const id = useId();
  return (
    <>
      <label className="setting-toggle" htmlFor={id}>
        <Switch
          id={id}
          checked={checked}
          disabled={disabled}
          aria-describedby={shown ? `${id}-hint` : undefined}
          onChange={({ target }) => voice.watchLink.choose(change(target.checked))}
        />
        {label}
      </label>
      {shown ? (
        <p id={`${id}-hint`} className={warning ? 'note note--warning' : 'field-hint'}>
          {hint}
        </p>
      ) : null}
    </>
  );
}
