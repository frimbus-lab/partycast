// The middle column of the share picker: what the room hears. A window's own sound alone
// where the capture helper can take it (Windows 10 2004 and later, ADR 0027); the
// computer's whole sound where Electron can capture it (Windows); or none. Each is
// offered only where the server allows audio, and an option that cannot work here, or
// for the source chosen, stays, disabled, with the reason.

import type { AppAudioSupport, ShareAudio } from '../../shared/app-audio';
import type { CaptureAudio, CaptureSource } from '../../shared/capture';
import { useI18n } from '../i18n/context';
import { SpeakerIcon, SpeakerOffIcon, WindowIcon } from '../ui/voice-icons';
import { ChoiceCard } from './ChoiceCard';
import { Column } from './Column';

export interface AudioChoice {
  /** What the system and the server allow. */
  readonly offered: { readonly audio: CaptureAudio; readonly appAudio: AppAudioSupport };
  /** The source chosen now, whose sound "Only …" would be. */
  readonly source: CaptureSource | undefined;
  /** The sounds the source chosen can be shared with (`soundsFor`). */
  readonly sounds: readonly ShareAudio[];
  readonly checked: ShareAudio;
  change(audio: ShareAudio): void;
}

export function AudioChooser({ choice }: { choice: AudioChoice }) {
  const { t } = useI18n();
  const pick = (audio: ShareAudio) => ({
    checked: choice.checked === audio,
    disabled: !choice.sounds.includes(audio),
    pick: () => choice.change(audio),
  });
  return (
    <Column text={{ title: t('voice.picker.audio'), hint: t('voice.picker.audioHint') }}>
      {(titleId) => (
        <div className="picker__choices" role="radiogroup" aria-labelledby={titleId}>
          <ChoiceCard option={appOption(t, choice)} state={pick('app')} />
          <ChoiceCard
            option={{
              name: 'audio',
              title: t('voice.picker.system'),
              hint: t(systemHint(choice.offered.audio)),
              icon: <SpeakerIcon />,
            }}
            state={pick('system')}
          />
          <ChoiceCard
            option={{
              name: 'audio',
              title: t('voice.picker.silent'),
              hint: t('voice.picker.silentHint'),
              icon: <SpeakerOffIcon />,
            }}
            state={pick('none')}
          />
        </div>
      )}
    </Column>
  );
}

/** "Only Hades II", with what it shares, or why it cannot. */
function appOption(t: ReturnType<typeof useI18n>['t'], choice: AudioChoice) {
  const window = choice.source?.kind === 'window' ? choice.source : undefined;
  return {
    name: 'audio',
    title: window ? t('voice.picker.app', { app: window.name }) : t('voice.picker.appGeneric'),
    hint: t(appHint(choice.offered.appAudio, window !== undefined)),
    icon: <WindowIcon />,
  };
}

function appHint(support: AppAudioSupport, window: boolean) {
  switch (support) {
    case 'available':
      return window ? ('voice.picker.appHint' as const) : ('voice.picker.appScreen' as const);
    case 'notAllowed':
      return 'voice.picker.audioNotAllowed' as const;
    case 'oldWindows':
      return 'voice.picker.appOldWindows' as const;
    case 'missing':
      return 'voice.picker.appMissing' as const;
    default:
      return 'voice.picker.appUnsupported' as const;
  }
}

function systemHint(audio: CaptureAudio) {
  if (audio === 'available') {
    return 'voice.picker.systemHint' as const;
  }
  return audio === 'notAllowed'
    ? ('voice.picker.audioNotAllowed' as const)
    : ('voice.picker.audioUnsupported' as const);
}
