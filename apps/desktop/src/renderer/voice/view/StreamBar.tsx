// The bar under a stream: whose it is, how it is arriving, its sound, focus or back to
// the grid, full screen, and stop watching. A thumbnail keeps only its sound's switch,
// focus and stop; full screen keeps everything but focus.

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { CloseIcon } from '../../ui/icons';
import { Tooltip } from '../../ui/Tooltip';
import { ExitFullscreenIcon, FocusIcon, FullscreenIcon, GridIcon } from '../../ui/voice-icons';
import type { VideoStats } from '../stream-stats';
import type { FullscreenControl } from './fullscreen';
import { standalone } from './labels';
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
  const thumbnail = tile.layout === 'thumbnail' && !state.fullscreen.active;
  return (
    <div className="stream-bar">
      <span className="stream-bar__name">{standalone(tile.label)}</span>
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
      <RemoveButton tile={tile} />
    </div>
  );
}

/**
 * Stop watching. Focus then goes to the next stream's own Stop, or the one before, or, with
 * none left, to the voice view itself, rather than to the page's start.
 */
function RemoveButton({ tile }: { tile: Tile }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const stop = t('voice.watch.stop', { video: tile.label });
  const remove = (button: HTMLElement) => {
    const item = button.closest('li');
    const neighbour = item?.nextElementSibling ?? item?.previousElementSibling;
    const next = neighbour?.querySelector<HTMLElement>('.stream-bar__remove');
    const view = button.closest<HTMLElement>('main');
    voice.videos.watch(tile.key, false);
    (next ?? view)?.focus();
  };
  return (
    <Tooltip content={stop}>
      <button
        type="button"
        className="icon-button stream-bar__button stream-bar__remove"
        aria-label={stop}
        onClick={(event) => remove(event.currentTarget)}
      >
        <CloseIcon />
      </button>
    </Tooltip>
  );
}

/** Focus on this stream, or, focused, back to the grid. */
function FocusButton({ tile }: { tile: Tile }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const focused = tile.layout === 'focused';
  const label = focused ? t('voice.watch.all') : t('voice.watch.focus', { video: tile.label });
  return (
    <Tooltip content={label}>
      <button
        type="button"
        className="icon-button stream-bar__button"
        aria-label={label}
        onClick={() => voice.videos.focus(focused ? undefined : tile.key)}
      >
        {focused ? <GridIcon /> : <FocusIcon />}
      </button>
    </Tooltip>
  );
}

function FullscreenButton({ label, fullscreen }: { label: string; fullscreen: FullscreenControl }) {
  const { t } = useI18n();
  const text = fullscreen.active
    ? t('voice.stream.exitFullscreen')
    : t('voice.stream.fullscreen', { video: label });
  return (
    <Tooltip content={text}>
      <button
        type="button"
        className="icon-button stream-bar__button"
        aria-label={text}
        onClick={fullscreen.toggle}
      >
        {fullscreen.active ? <ExitFullscreenIcon /> : <FullscreenIcon />}
      </button>
    </Tooltip>
  );
}
