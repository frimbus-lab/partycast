// The middle column of the share picker: what the room hears. The computer's whole sound
// where Electron can capture it (Windows) and the server allows it, or none; an option
// that cannot work here stays, disabled, with the reason. Sharing one application's sound
// alone needs a native helper and comes later.

import { useId } from 'react';

import type { CaptureAudio } from '../../shared/capture';
import { useI18n } from '../i18n/context';
import { SpeakerIcon, SpeakerOffIcon } from '../ui/voice-icons';
import { ChoiceCard } from './ChoiceCard';

export function AudioChooser(props: {
  audio: CaptureAudio;
  checked: boolean;
  change: (audio: boolean) => void;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const available = props.audio === 'available';
  const why =
    props.audio === 'notAllowed' ? 'voice.picker.audioNotAllowed' : 'voice.picker.audioUnsupported';
  return (
    <section className="picker__column" aria-labelledby={titleId}>
      <h2 id={titleId} className="picker__heading">
        {t('voice.picker.audio')}
      </h2>
      <p className="picker__hint">{t('voice.picker.audioHint')}</p>
      <div className="picker__choices" role="radiogroup" aria-labelledby={titleId}>
        <ChoiceCard
          option={{ name: 'audio', icon: <SpeakerIcon />, title: t('voice.picker.system') }}
          hint={available ? t('voice.picker.systemHint') : t(why)}
          state={{ checked: available && props.checked, disabled: !available }}
          pick={() => props.change(true)}
        />
        <ChoiceCard
          option={{ name: 'audio', icon: <SpeakerOffIcon />, title: t('voice.picker.silent') }}
          hint={t('voice.picker.silentHint')}
          state={{ checked: !available || !props.checked, disabled: false }}
          pick={() => props.change(false)}
        />
      </div>
    </section>
  );
}
