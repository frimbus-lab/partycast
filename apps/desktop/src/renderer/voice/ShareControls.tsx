// Sharing a screen from the voice panel: the button that opens the main process's picker
// or stops the share, and, while sharing, a note that says so with the quality, what
// strains the share if anything does (share-health.ts), who watches, Stop, and the
// invitation to watch it in a browser (voice.md §8).

import { useId, useSyncExternalStore } from 'react';

import type { ShareAudio } from '../../shared/app-audio';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { inChannel } from '../store/voice-state';
import { Select } from '../ui/controls';
import { Tooltip } from '../ui/Tooltip';
import { ScreenShareIcon, ScreenShareOffIcon } from '../ui/voice-icons';
import { AudienceNote } from './AudienceNote';
import type { ShareStrain } from './share-health';
import {
  isShareQuality,
  MAX_SCREEN_SHARES,
  SHARE_QUALITIES,
  type ShareQuality,
  type ShareView,
} from './shares';
import type { VoiceView } from './voice-session';
import { useWatchLink } from './watch-link/hooks';
import { WatchLinkInvite } from './watch-link/WatchLinkInvite';

/** Share, or stop sharing; off while the channel already shows the most shares (voice.md §5). */
export function ShareButton({ view }: { view: VoiceView }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const full = useChannelFull(view);
  const { state } = view.share;
  if (!view.share.allowed) {
    return null;
  }
  const sharing = state !== 'off';
  const label = sharing ? t('voice.share.stop') : t('voice.share.start');
  const run = sharing ? () => voice.stopSharing() : () => voice.share();
  return (
    <Tooltip content={full && !sharing ? t('voice.share.full') : label}>
      <button
        type="button"
        className="icon-button voice-panel__button"
        aria-pressed={sharing}
        aria-label={t('voice.share.start')}
        disabled={(full && !sharing) || view.phase !== 'connected'}
        onClick={() => {
          run().catch((error: unknown) => console.error('Could not share the screen', error));
        }}
      >
        {sharing ? <ScreenShareOffIcon /> : <ScreenShareIcon />}
      </button>
    </Tooltip>
  );
}

/** "You are sharing your screen", its quality, and Stop. */
export function SharingNote({ view }: { view: VoiceView }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const { state, audio, quality } = view.share;
  if (state === 'off') {
    return null;
  }
  if (state === 'starting') {
    return <p className="voice-panel__sharing">{t('voice.share.starting')}</p>;
  }
  return (
    <div className="voice-panel__sharing" role="status">
      <p>{sharingText(t, audio, view.share.app)}</p>
      <HealthNote share={view.share} />
      <div className="voice-panel__sharing-row">
        <QualitySelect quality={quality} />
        <button
          type="button"
          className="button button--small button--danger"
          onClick={() => void voice.stopSharing()}
        >
          {t('voice.share.stop')}
        </button>
      </div>
      <AudienceNote view={view} />
      <WatchLinkInvite view={view} />
    </div>
  );
}

/** What the note says is shared: the screen, with the computer's or one application's sound. */
function sharingText(t: Translate, audio: ShareAudio, app: string | undefined): string {
  if (audio === 'app' && app) {
    return t('voice.share.sharingApp', { app });
  }
  return t(audio === 'system' ? 'voice.share.sharingAudio' : 'voice.share.sharing');
}

/**
 * What strains the share, and what may help, just above the quality that can ease it;
 * empty while nothing does. Announced politely, never as an alert: nothing is wrong with
 * the share, it is only sent with less than it could.
 */
function HealthNote({ share }: { share: ShareView }) {
  const { t } = useI18n();
  const { health, quality } = share;
  const guests = useGuestsLoad();
  const remedy = (strain: ShareStrain) =>
    quality === SHARE_QUALITIES[0]
      ? t(`voice.share.health.lowest.${strain}`)
      : t('voice.share.health.lower');
  const note = health && [t(`voice.share.health.${health}`), remedy(health), guests];
  return (
    <p className="voice-panel__health" role="status">
      {note ? note.filter(Boolean).join(' ') : null}
    </p>
  );
}

/**
 * While a watch link lives, the share is encoded and sent a second time for browser
 * guests: what a strained share's note adds about them, and how to lighten it.
 */
function useGuestsLoad(): string | undefined {
  const { t } = useI18n();
  const { link, choices } = useWatchLink();
  if (link.state !== 'live') {
    return undefined;
  }
  return t(choices.fullQuality ? 'watchLink.health.full' : 'watchLink.health.modest');
}

/** The share's quality preset, changed live. */
function QualitySelect({ quality }: { quality: ShareQuality }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const id = useId();
  return (
    <>
      <label htmlFor={id} className="visually-hidden">
        {t('voice.share.quality')}
      </label>
      <Select
        id={id}
        className="voice-panel__quality"
        value={quality}
        onChange={({ target }) =>
          isShareQuality(target.value) && voice.setShareQuality(target.value)
        }
      >
        {SHARE_QUALITIES.map((option) => (
          <option key={option} value={option}>
            {t(`voice.share.qualities.${option}`)}
          </option>
        ))}
      </Select>
    </>
  );
}

/** Whether the voice channel joined already shows the most screen shares. */
function useChannelFull(view: VoiceView): boolean {
  const { connections } = useServices();
  return useSyncExternalStore(connections.subscribe, () => {
    const connection = view.channel && connections.get(view.channel.origin);
    if (!connection || !view.channel) {
      return false;
    }
    const states = inChannel(connection.getState().voice, view.channel.channelId);
    return states.filter((state) => state.screen).length >= MAX_SCREEN_SHARES;
  });
}
