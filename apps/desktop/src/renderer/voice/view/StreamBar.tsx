// The bar under a stream: whose it is, how it is arriving, its sound, focus or back to
// the grid, full screen, and stop watching. A thumbnail keeps only its sound's switch,
// focus and stop; full screen keeps everything but focus.

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { CloseIcon } from '../../ui/icons';
import { ExitFullscreenIcon, FocusIcon, FullscreenIcon, GridIcon } from '../../ui/voice-icons';
import type { VideoStats } from '../stream-stats';
import type { FullscreenControl } from './fullscreen';
import { StreamAudioControls } from './StreamAudioControls';
import { StatsButton } from './StreamStatsView';
import type { Tile } from './StreamTile';

export interface BarState {
  readonly stats: VideoStats | undefined;
  readonly fullscreen: FullscreenControl;
  readonly statsOpen: boolean;
  toggleStats(): void;
}

export function StreamBar({ tile, state }: { tile: Tile; state: BarState }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const thumbnail = tile.layout === 'thumbnail' && !state.fullscreen.active;
  const stop = t('voice.watch.stop', { video: tile.label });
  return (
    <div className="stream-bar">
      <span className="stream-bar__name">{tile.label}</span>
      {thumbnail ? null : (
        <StatsButton
          video={tile.label}
          stats={state.stats}
          open={{ open: state.statsOpen, toggle: state.toggleStats }}
        />
      )}
      <StreamAudioControls tile={tile} compact={thumbnail} />
      {state.fullscreen.active ? null : <FocusButton tile={tile} />}
      {thumbnail || !state.fullscreen.supported ? null : (
        <FullscreenButton label={tile.label} fullscreen={state.fullscreen} />
      )}
      <button
        type="button"
        className="icon-button stream-bar__button"
        aria-label={stop}
        title={stop}
        onClick={() => voice.videos.watch(tile.key, false)}
      >
        <CloseIcon />
      </button>
    </div>
  );
}

/** Focus on this stream, or, focused, back to the grid. */
function FocusButton({ tile }: { tile: Tile }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const focused = tile.layout === 'focused';
  const label = focused ? t('voice.watch.all') : t('voice.watch.focus', { video: tile.label });
  return (
    <button
      type="button"
      className="icon-button stream-bar__button"
      aria-label={label}
      title={label}
      onClick={() => voice.videos.focus(focused ? undefined : tile.key)}
    >
      {focused ? <GridIcon /> : <FocusIcon />}
    </button>
  );
}

function FullscreenButton({ label, fullscreen }: { label: string; fullscreen: FullscreenControl }) {
  const { t } = useI18n();
  const text = fullscreen.active
    ? t('voice.stream.exitFullscreen')
    : t('voice.stream.fullscreen', { video: label });
  return (
    <button
      type="button"
      className="icon-button stream-bar__button"
      aria-label={text}
      title={text}
      onClick={fullscreen.toggle}
    >
      {fullscreen.active ? <ExitFullscreenIcon /> : <FullscreenIcon />}
    </button>
  );
}
