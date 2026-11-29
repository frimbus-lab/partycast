// A screen share's own sound: mute it, and its volume from 0% to 100%, on this device
// only, kept while it is watched whatever the layout. Muting is local, so the sound keeps
// arriving and comes back at once (ADR 0018). A share without sound says so; a camera
// has none to control.

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { Slider } from '../../ui/controls';
import { Tooltip } from '../../ui/Tooltip';
import { SpeakerIcon, SpeakerOffIcon } from '../../ui/voice-icons';
import { useVoiceView } from '../hooks';
import { parseVideoKey, streamAudio } from '../videos';
import type { Tile } from './StreamTile';

export function StreamAudioControls({ tile, compact }: { tile: Tile; compact: boolean }) {
  const { t } = useI18n();
  const { watch } = useVoiceView();
  if (parseVideoKey(tile.key).kind === 'camera') {
    return null;
  }
  if (!watch.audible.has(tile.key)) {
    const silent = t('voice.stream.silent', { video: tile.label });
    return (
      <span className="stream-bar__silent" title={silent}>
        <SpeakerOffIcon />
        <span className="visually-hidden">{silent}</span>
      </span>
    );
  }
  return (
    <>
      <MuteButton tile={tile} />
      {compact ? null : <VolumeSlider tile={tile} />}
    </>
  );
}

function MuteButton({ tile }: { tile: Tile }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const { muted } = streamAudio(useVoiceView().watch, tile.key);
  const label = t('voice.stream.mute', { video: tile.label });
  return (
    <Tooltip content={muted ? t('voice.stream.unmute', { video: tile.label }) : label}>
      <button
        type="button"
        className="icon-button stream-bar__button"
        aria-pressed={muted}
        aria-label={label}
        onClick={() => voice.videos.setAudio(tile.key, { muted: !muted })}
      >
        {muted ? <SpeakerOffIcon /> : <SpeakerIcon />}
      </button>
    </Tooltip>
  );
}

function VolumeSlider({ tile }: { tile: Tile }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const { volume } = streamAudio(useVoiceView().watch, tile.key);
  const percent = Math.round(volume * 100);
  return (
    <Slider
      className="stream-bar__volume"
      min={0}
      max={100}
      step={5}
      value={percent}
      aria-label={t('voice.stream.volume', { video: tile.label })}
      aria-valuetext={t('voice.stream.volumeValue', { value: percent })}
      onChange={({ target }) =>
        voice.videos.setAudio(tile.key, { volume: Number(target.value) / 100 })
      }
    />
  );
}
