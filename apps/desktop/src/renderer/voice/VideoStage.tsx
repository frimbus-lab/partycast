// Others' screen shares and cameras the member watches, in the main area of the server
// they are in voice on: tiled, or one focused large with the others beside it. Video only;
// a share's audio plays with the voice channel's (livekit-room.ts).

import { useEffect, useId, useRef, useState } from 'react';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import type { ServerState } from '../store/server-state';
import { useVoiceView } from './hooks';
import { parseVideoKey, type VideoKind } from './videos';

/** Whether the member watches videos in voice on the server at `origin`. */
export function useWatchingOn(origin: string): boolean {
  const { voice } = useServices();
  const view = useVoiceView();
  return voice.isIn(origin) && view.watch.watching.length > 0;
}

/** "Ana's screen", "Ana's camera": a video by whose and what it is. */
export function videoLabel(t: Translate, kind: VideoKind, name: string): string {
  return t(`voice.watch.video.${kind}`, { name });
}

export function VideoStage({ state }: { state: ServerState }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const { watching, focused } = useVoiceView().watch;
  const titleId = useId();
  const label = (key: string) => {
    const { kind, memberId } = parseVideoKey(key);
    return videoLabel(t, kind, state.members.get(memberId)?.nickname ?? t('admin.someone'));
  };
  const layout = focused === undefined ? '' : ' video-stage__tiles--focused';
  return (
    <main id="content" className="main video-stage" tabIndex={-1} aria-labelledby={titleId}>
      <header className="video-stage__header">
        <h2 id={titleId} className="video-stage__title">
          {t('voice.watch.title')}
        </h2>
        <BackToChat close={() => voice.videos.stopWatching()} />
      </header>
      <ul className={`video-stage__tiles${layout}`}>
        {watching.map((key) => (
          <VideoTile key={key} tile={{ key, label: label(key), focused: focused === key }} />
        ))}
      </ul>
    </main>
  );
}

function BackToChat({ close }: { close: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" className="button button--small" onClick={close}>
      {t('voice.watch.close')}
    </button>
  );
}

interface Tile {
  readonly key: string;
  readonly label: string;
  readonly focused: boolean;
}

/** One video: its picture once it plays, whose it is, focus or show all, and stop. */
function VideoTile({ tile }: { tile: Tile }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const { key, label, focused } = tile;
  useEffect(() => {
    const element = video.current;
    return element ? voice.videos.show(key, element) : undefined;
  }, [voice, key]);
  return (
    <li className={`video-tile${focused ? ' video-tile--focused' : ''}`} data-video={key}>
      <video
        ref={video}
        className="video-tile__video"
        autoPlay
        playsInline
        muted
        aria-label={label}
        onPlaying={() => setPlaying(true)}
      />
      {playing ? null : <p className="video-tile__waiting">{t('voice.watch.waiting')}</p>}
      <TileCaption tile={tile} />
    </li>
  );
}

/** Whose video it is, focus on it or show all, and stop watching it. */
function TileCaption({ tile }: { tile: Tile }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const { key, label, focused } = tile;
  return (
    <div className="video-tile__caption">
      <span className="video-tile__name">{label}</span>
      <button
        type="button"
        className="text-button"
        onClick={() => voice.videos.focus(focused ? undefined : key)}
      >
        {focused ? t('voice.watch.all') : t('voice.watch.focus', { video: label })}
      </button>
      <button type="button" className="text-button" onClick={() => voice.videos.watch(key, false)}>
        {t('voice.watch.stop', { video: label })}
      </button>
    </div>
  );
}
