// The voice view: the main area of the server the member is in voice on, until they go
// back to chat (ADR 0018). With no video watched it shows everyone in the channel as
// cards; with some, the streams, tiled or one focused. Notes say why a video was refused
// or that the connection looks strained; the member's own share shows as a preview, and
// the dock keeps the voice controls at hand.

import { useId } from 'react';

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import type { ServerState } from '../../store/server-state';
import { SpeakerIcon } from '../../ui/voice-icons';
import { useVoiceView } from '../hooks';
import { MAX_WATCHED } from '../videos';
import { AlsoLive } from './AlsoLive';
import { ParticipantGrid } from './ParticipantGrid';
import { PreviewToggle, SelfPreview } from './SelfPreview';
import { StreamStage } from './StreamStage';
import { useStreamStats } from './useStreamStats';
import { VoiceDock } from './VoiceDock';

/** The server the voice view is on, as the server view knows it. */
export interface ViewServer {
  readonly origin: string;
  readonly state: ServerState;
}

export function VoiceView({ server }: { server: ViewServer }) {
  const { t } = useI18n();
  const view = useVoiceView();
  const streaming = view.watch.watching.length > 0;
  const stats = useStreamStats(streaming);
  return (
    <main
      id="content"
      className="main voice-view"
      tabIndex={-1}
      aria-label={t('voice.view.title')}
      data-layout={streaming ? 'streams' : 'people'}
    >
      <ViewHeader server={server} />
      <ViewNotes strained={stats.strained} />
      <div className="voice-view__body">
        {streaming ? (
          <StreamStage server={server} stats={stats.videos} />
        ) : (
          <ParticipantGrid server={server} />
        )}
        <SelfPreview />
      </div>
      <VoiceDock />
    </main>
  );
}

/** The channel's name, the videos live but not watched, and the way back to chat. */
function ViewHeader({ server }: { server: ViewServer }) {
  const { t } = useI18n();
  const { navigation } = useServices();
  const view = useVoiceView();
  const titleId = useId();
  const channel = server.state.voiceChannels.find((c) => c.id === view.channel?.channelId);
  return (
    <header className="voice-view__header">
      <h2 id={titleId} className="voice-view__title">
        <SpeakerIcon />
        <span>{channel?.name}</span>
      </h2>
      {view.watch.watching.length > 0 ? <AlsoLive server={server} /> : null}
      {view.watch.previewHidden ? <PreviewToggle /> : null}
      <button
        type="button"
        className="button button--small voice-view__back"
        onClick={() => navigation.showVoice(server.origin, false)}
      >
        {t('voice.view.back')}
      </button>
    </header>
  );
}

/** Why a video was refused, until dismissed; and a downlink that looks strained. */
function ViewNotes({ strained }: { strained: { rate: number } | undefined }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const { refused, watching } = useVoiceView().watch;
  return (
    <div className="voice-view__notes" role="status">
      {refused ? (
        <p className="note voice-view__note">
          {t('voice.watch.full', { count: MAX_WATCHED })}{' '}
          <button
            type="button"
            className="text-button"
            onClick={() => voice.videos.dismissRefusal()}
          >
            {t('voice.view.dismiss')}
          </button>
        </p>
      ) : null}
      {strained ? (
        <p className="note voice-view__note">
          {t('voice.watch.strained', { count: watching.length, rate: strained.rate })}
        </p>
      ) : null}
    </div>
  );
}
