// How loud one person plays for this member, 0% to 200%, kept in the settings by server
// and member (ADR 0011: the client owns it). It is saved when the slider is let go, and
// applies from then on, in the call and later.

import { useId, useState } from 'react';

import { volumeKey } from '../../shared/settings';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { useSettings } from '../store/hooks';
import { Dialog } from '../ui/Dialog';
import type { VoiceChannelsServer } from './VoiceChannels';
import { DEFAULT_VOLUME, volumeOf, withVolume } from './volumes';

export interface VolumeDialogProps {
  readonly server: VoiceChannelsServer;
  readonly memberId: number;
  readonly close: () => void;
}

export function VolumeDialog({ server, memberId, close }: VolumeDialogProps) {
  const { t } = useI18n();
  const name = server.state.members.get(memberId)?.nickname ?? t('admin.someone');
  const volume = useVolume(server.connection.server.fingerprint, memberId);
  const title = t('voice.volume.title', { name });
  return (
    <Dialog options={{ label: title, close, className: 'volume-dialog' }}>
      <h2 className="dialog__title">{title}</h2>
      <VolumeSlider title={title} volume={volume} />
      <div className="button-row dialog__buttons">
        <button
          type="button"
          className="button button--quiet"
          disabled={volume.shown === DEFAULT_VOLUME}
          onClick={() => volume.save(DEFAULT_VOLUME)}
        >
          {t('voice.volume.reset')}
        </button>
        <button type="button" className="button button--small" onClick={close}>
          {t('voice.volume.done')}
        </button>
      </div>
    </Dialog>
  );
}

type Volume = ReturnType<typeof useVolume>;

/** The stored volume, a draft while the slider moves, and saving it. */
function useVolume(fingerprint: string, memberId: number) {
  const { settings } = useServices();
  const { voice } = useSettings(settings);
  const [draft, setDraft] = useState<number>();
  const stored = volumeOf(voice, fingerprint, memberId);
  /** Saves `percent`, showing it until the settings have it. */
  const save = (percent: number) => {
    if (percent === stored) {
      setDraft(undefined);
      return;
    }
    const key = volumeKey(fingerprint, memberId);
    settings
      .changeFrom((current) => ({
        voice: { ...current.voice, volumes: withVolume(current.voice.volumes, key, percent) },
      }))
      .catch((error: unknown) => console.error('Could not save the volume', error))
      .finally(() => setDraft(undefined));
  };
  const shown = draft ?? stored;
  return { shown, move: setDraft, commit: () => save(shown), save };
}

function VolumeSlider({ title, volume }: { title: string; volume: Volume }) {
  const { t } = useI18n();
  const id = useId();
  const value = t('voice.volume.value', { value: volume.shown });
  return (
    <div className="volume-dialog__row">
      <input
        id={id}
        type="range"
        className="volume-dialog__slider"
        min={0}
        max={200}
        step={5}
        value={volume.shown}
        aria-label={title}
        aria-valuetext={value}
        data-autofocus
        onChange={({ target }) => volume.move(Number(target.value))}
        onPointerUp={volume.commit}
        onKeyUp={volume.commit}
        onBlur={volume.commit}
      />
      <output htmlFor={id} className="volume-dialog__value">
        {value}
      </output>
    </div>
  );
}
