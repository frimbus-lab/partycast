// The streams watched: one fills the stage, two sit side by side, three or four make two
// rows; focused, one is large with the others as thumbnails beneath it, and Escape goes
// back to the grid. Every layout is the same list of tiles, placed by CSS, so changing it
// never moves a video to another element, which would restart its decoder.

import { useEffect, useRef } from 'react';

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { useVoiceView } from '../hooks';
import type { VideoStats } from '../stream-stats';
import { labelOfKey } from './labels';
import { StreamTile, type TileLayout } from './StreamTile';
import type { ViewServer } from './VoiceView';

/** After leaving full screen with Escape, the same key press must not also unfocus. */
const ESCAPE_GRACE_MS = 250;

export interface StreamStageProps {
  readonly server: ViewServer;
  readonly stats: ReadonlyMap<string, VideoStats>;
}

export function StreamStage({ server, stats }: StreamStageProps) {
  const { t } = useI18n();
  const { watching, focused } = useVoiceView().watch;
  useEscapeUnfocuses(focused !== undefined);
  const layout = (key: string): TileLayout => {
    if (focused === undefined) {
      return 'tile';
    }
    return key === focused ? 'focused' : 'thumbnail';
  };
  return (
    <ul
      className="stream-stage"
      data-count={watching.length}
      data-focused={focused !== undefined}
      aria-label={t('voice.view.streams', { count: watching.length })}
    >
      {watching.map((key) => (
        <StreamTile
          key={key}
          tile={{ key, label: labelOfKey(t, server.state, key), layout: layout(key) }}
          stats={stats.get(key)}
        />
      ))}
    </ul>
  );
}

/** Escape shows every stream as a tile again, unless something else took the key. */
function useEscapeUnfocuses(focused: boolean): void {
  const { voice } = useServices();
  const leftFullscreenAt = useRef(0);
  useEffect(() => {
    const left = () => {
      if (!document.fullscreenElement) {
        leftFullscreenAt.current = performance.now();
      }
    };
    document.addEventListener('fullscreenchange', left);
    return () => document.removeEventListener('fullscreenchange', left);
  }, []);
  useEffect(() => {
    if (!focused) {
      return undefined;
    }
    const press = (event: KeyboardEvent) => {
      const justLeft = performance.now() - leftFullscreenAt.current < ESCAPE_GRACE_MS;
      const fullscreen = Boolean(document.fullscreenElement) || justLeft;
      if (event.key === 'Escape' && !event.defaultPrevented && !fullscreen) {
        voice.videos.focus(undefined);
      }
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [voice, focused]);
}
