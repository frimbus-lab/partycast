// One stream watched: its picture once it plays, MUTED when its sound is, and a bar with
// whose it is and its controls. Large or as a tile, the bar has them all; as a thumbnail
// beside a focused stream, only mute, focus and stop. The whole tile goes full screen.
// While its member is away, as when their connection starts over, it waits for the picture.

import { useEffect, useRef, useState } from 'react';

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { useVoiceView } from '../hooks';
import type { VideoStats } from '../stream-stats';
import { streamAudio } from '../videos';
import { useFullscreen } from './fullscreen';
import { standalone } from './labels';
import { StreamBar } from './StreamBar';
import { StatsPanel } from './StreamStatsView';

export type TileLayout = 'tile' | 'focused' | 'thumbnail';

export interface Tile {
  readonly key: string;
  readonly label: string;
  readonly layout: TileLayout;
}

export function StreamTile({ tile, stats }: { tile: Tile; stats: VideoStats | undefined }) {
  const { t } = useI18n();
  const { watch } = useVoiceView();
  const element = useRef<HTMLLIElement>(null);
  const fullscreen = useFullscreen(element, tile.key);
  const [statsOpen, setStatsOpen] = useState(false);
  const muted = watch.audible.has(tile.key) && streamAudio(watch, tile.key).muted;
  const showStats = statsOpen && tile.layout !== 'thumbnail';
  const toggleStats = () => setStatsOpen(!statsOpen);
  return (
    <li
      ref={element}
      className="stream-tile"
      data-video={tile.key}
      data-layout={fullscreen.active ? 'focused' : tile.layout}
      data-muted={muted}
      data-away={!watch.available.has(tile.key)}
    >
      <div className="stream-tile__media">
        <TileVideo tile={tile} />
        {muted ? <span className="stream-tile__muted">{t('voice.stream.muted')}</span> : null}
        {showStats ? <StatsPanel stats={stats} /> : null}
      </div>
      <StreamBar tile={tile} state={{ stats, fullscreen, statsOpen: showStats, toggleStats }} />
    </li>
  );
}

/**
 * The video itself, silent: a stream's sound plays through the voice mix (livekit-room.ts).
 * Waiting until it plays, and again while its member is away and until it plays once back.
 */
function TileVideo({ tile }: { tile: Tile }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const away = !useVoiceView().watch.available.has(tile.key);
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const element = video.current;
    return element ? voice.videos.show(tile.key, element) : undefined;
  }, [voice, tile.key]);
  useEffect(() => {
    if (away) {
      setPlaying(false);
    }
  }, [away]);
  return (
    <>
      <video
        ref={video}
        className="stream-tile__video"
        autoPlay
        playsInline
        muted
        aria-label={standalone(tile.label)}
        onPlaying={() => setPlaying(true)}
        onEmptied={() => setPlaying(false)}
        onWaiting={() => setPlaying(false)}
      />
      {playing && !away ? null : <p className="stream-tile__waiting">{t('voice.watch.waiting')}</p>}
    </>
  );
}
