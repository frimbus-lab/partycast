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
  const available = choice.audio === 'available';
  const why =
    choice.audio === 'notAllowed'
      ? 'voice.picker.audioNotAllowed'
      : 'voice.picker.audioUnsupported';
  const system = { checked: available && choice.checked, disabled: !available };
  const option = (title: string, hint: string) => ({ name: 'audio', title, hint });
  return (
    <Column text={{ title: t('voice.picker.audio'), hint: t('voice.picker.audioHint') }}>
      {(titleId) => (
        <div className="picker__choices" role="radiogroup" aria-labelledby={titleId}>
          <ChoiceCard
            option={{
              ...option(
                t('voice.picker.system'),
                available ? t('voice.picker.systemHint') : t(why),
              ),
              icon: <SpeakerIcon />,
            }}
            state={{ ...system, pick: () => choice.change(true) }}
          />
          <ChoiceCard
            option={{
              ...option(t('voice.picker.silent'), t('voice.picker.silentHint')),
              icon: <SpeakerOffIcon />,
            }}
            state={{ checked: !system.checked, disabled: false, pick: () => choice.change(false) }}
          />
        </div>
      )}
    </Column>
  );
}
