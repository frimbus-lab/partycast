// Others' screen shares the member watches, in the main area of the server they are in
// voice on: tiled, or one focused large with the others beside it. Video only; a share's
// audio plays with the voice channel's (livekit-room.ts).

import { useEffect, useId, useRef, useState } from 'react';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import type { ServerState } from '../store/server-state';
import { useVoiceView } from './hooks';

/** Whether the member watches screen shares in voice on the server at `origin`. */
export function useWatchingOn(origin: string): boolean {
  const { voice } = useServices();
  const view = useVoiceView();
  return voice.isIn(origin) && view.watch.watching.length > 0;
}

export function ShareStage({ state }: { state: ServerState }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const { watching, focused } = useVoiceView().watch;
  const titleId = useId();
  const name = (memberId: number) => state.members.get(memberId)?.nickname ?? t('admin.someone');
  const layout = focused === undefined ? '' : ' share-stage__tiles--focused';
  return (
    <main id="content" className="main share-stage" tabIndex={-1} aria-labelledby={titleId}>
      <header className="share-stage__header">
        <h2 id={titleId} className="share-stage__title">
          {t('voice.watch.title')}
        </h2>
        <button type="button" className="button button--small" onClick={() => voice.stopWatching()}>
          {t('voice.watch.close')}
        </button>
      </header>
      <ul className={`share-stage__tiles${layout}`}>
        {watching.map((memberId) => (
          <ShareTile
            key={memberId}
            share={{ memberId, name: name(memberId), focused: focused === memberId }}
          />
        ))}
      </ul>
    </main>
  );
}

interface TileShare {
  readonly memberId: number;
  readonly name: string;
  readonly focused: boolean;
}

/** One share: its picture once it plays, whose it is, focus or show all, and stop. */
function ShareTile({ share }: { share: TileShare }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const { memberId, name, focused } = share;
  useEffect(() => {
    const element = video.current;
    return element ? voice.showShare(memberId, element) : undefined;
  }, [voice, memberId]);
  return (
    <li className={`share-tile${focused ? ' share-tile--focused' : ''}`} data-share={memberId}>
      <video
        ref={video}
        className="share-tile__video"
        autoPlay
        playsInline
        muted
        aria-label={name}
        onPlaying={() => setPlaying(true)}
      />
      {playing ? null : <p className="share-tile__waiting">{t('voice.watch.waiting')}</p>}
      <TileCaption share={share} />
    </li>
  );
}

/** Whose share it is, focus on it or show all, and stop watching it. */
function TileCaption({ share }: { share: TileShare }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const { memberId, name, focused } = share;
  return (
    <div className="share-tile__caption">
      <span className="share-tile__name">{name}</span>
      <button
        type="button"
        className="text-button"
        onClick={() => voice.focus(focused ? undefined : memberId)}
      >
        {focused ? t('voice.watch.all') : t('voice.watch.focus', { name })}
      </button>
      <button type="button" className="text-button" onClick={() => voice.watch(memberId, false)}>
        {t('voice.watch.stop', { name })}
      </button>
    </div>
  );
}
