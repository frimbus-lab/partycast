// The middle column of the share picker: what the room hears. The computer's whole sound
// where Electron can capture it (Windows) and the server allows it, or none; an option
// that cannot work here stays, disabled, with the reason. Sharing one application's sound
// alone needs a native helper and comes later.

import type { CaptureAudio } from '../../shared/capture';
import { useI18n } from '../i18n/context';
import { SpeakerIcon, SpeakerOffIcon } from '../ui/voice-icons';
import { ChoiceCard } from './ChoiceCard';
import { Column } from './Column';

export interface AudioChoice {
  readonly audio: CaptureAudio;
  readonly checked: boolean;
  change(audio: boolean): void;
}

export function AudioChooser({ choice }: { choice: AudioChoice }) {
  const { t } = useI18n();
  return (
    <Column text={{ title: t('voice.picker.audio'), hint: t('voice.picker.audioHint') }}>
      {(titleId) => (
        <div className="picker__choices" role="radiogroup" aria-labelledby={titleId}>
          <SystemSound choice={choice} />
          <ChoiceCard
            option={{
              name: 'audio',
              title: t('voice.picker.silent'),
              hint: t('voice.picker.silentHint'),
              icon: <SpeakerOffIcon />,
            }}
            state={{
              checked: !systemChecked(choice),
              disabled: false,
              pick: () => choice.change(false),
            }}
          />
        </div>
      )}
    </Column>
  );
}

const systemChecked = (choice: AudioChoice) => choice.audio === 'available' && choice.checked;

/** The computer's whole sound, or, disabled, why it cannot be shared here. */
function SystemSound({ choice }: { choice: AudioChoice }) {
  const { t } = useI18n();
  const available = choice.audio === 'available';
  const why =
    choice.audio === 'notAllowed'
      ? 'voice.picker.audioNotAllowed'
      : 'voice.picker.audioUnsupported';
  return (
    <ChoiceCard
      option={{
        name: 'audio',
        title: t('voice.picker.system'),
        hint: available ? t('voice.picker.systemHint') : t(why),
        icon: <SpeakerIcon />,
      }}
      state={{
        checked: systemChecked(choice),
        disabled: !available,
        pick: () => choice.change(true),
      }}
    />
  );
}
