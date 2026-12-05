// The voice panel at the foot of the sidebar while the member is in voice, on any server:
// where they are, how it is going, mute, deafen, share the screen and leave, the key held,
// and the way to the voice view. A problem that ended voice or muted the microphone stays until dismissed.

import { useSyncExternalStore } from 'react';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';
import { useSettings } from '../store/hooks';
import { Tooltip } from '../ui/Tooltip';
import {
  GridIcon,
  HeadphonesIcon,
  HeadphonesOffIcon,
  LeaveIcon,
  MicrophoneIcon,
  MicrophoneOffIcon,
} from '../ui/voice-icons';
import { CameraButton, CameraPreview, TurnOffBlurButton } from './CameraControls';
import { useVoiceView } from './hooks';
import { keyLabel } from './keys';
import { ShareButton, SharingNote } from './ShareControls';
import type { VoiceProblem, VoiceView } from './voice-session';

/** The voice panel, in the sidebar of the server at `here`. */
export function VoicePanel({ here }: { here: string }) {
  const { t } = useI18n();
  const view = useVoiceView();
  const where = useVoiceWhere(view);
  if (view.phase === 'idle') {
    return view.problem ? <ProblemNote problem={view.problem} /> : null;
  }
  return (
    <section className="voice-panel" aria-label={t('voice.panel.label')}>
      <div className="voice-panel__status">
        <p className="voice-panel__state" role="status" data-phase={view.phase}>
          {t(`voice.panel.${view.phase}`)}
        </p>
        {where ? <p className="voice-panel__where">{where}</p> : null}
        <KeyHint view={view} />
      </div>
      <SharingNote view={view} />
      <CameraPreview view={view} />
      <Controls view={view} />
      <VoiceViewButton view={view} here={here} />
      {view.problem ? <ProblemNote problem={view.problem} /> : null}
    </section>
  );
}

/** "Channel · Server" for the channel joined, while its server is connected. */
function useVoiceWhere(view: VoiceView): string | undefined {
  const { t } = useI18n();
  const { connections } = useServices();
  return useSyncExternalStore(connections.subscribe, () => {
    const connection = view.channel && connections.get(view.channel.origin);
    const channel = connection
      ?.getState()
      .voiceChannels.find((candidate) => candidate.id === view.channel?.channelId);
    return connection && channel
      ? t('voice.panel.where', { channel: channel.name, server: connection.server.name })
      : undefined;
  });
}

/** How the member is heard: only listening, or what holding the key does in their mode. */
function KeyHint({ view }: { view: VoiceView }) {
  const { t } = useI18n();
  const { settings } = useServices();
  const { voice } = useSettings(settings);
  if (view.listenOnly) {
    return <p className="voice-panel__ptt">{t('voice.panel.listenOnly')}</p>;
  }
  if (voice.inputMode === 'voiceActivity' || view.selfMute || view.selfDeaf) {
    return null;
  }
  const state = voice.inputMode === 'pushToTalk' ? view.talking && 'held' : view.keyMuting;
  const hints = KEY_HINTS[voice.inputMode];
  const hint = (state && hints[state]) || hints.idle;
  return (
    <p className={`voice-panel__ptt${hint.modifier ? ` voice-panel__ptt--${hint.modifier}` : ''}`}>
      {t(hint.text, { key: keyLabel(t, voice.pushToTalkKey) })}
    </p>
  );
}

interface KeyHintText {
  readonly modifier?: 'talking' | 'muting';
  readonly text:
    | 'voice.panel.pushToTalk'
    | 'voice.panel.talking'
    | 'voice.panel.pushToMute'
    | 'voice.panel.keyMuting'
    | 'voice.panel.keyLatched';
}

/** What the key hint says in each mode with a key, by what the key is doing. */
const KEY_HINTS: Readonly<
  Record<
    'pushToTalk' | 'pushToMute',
    { readonly idle: KeyHintText; readonly held: KeyHintText; readonly latched?: KeyHintText }
  >
> = {
  pushToTalk: {
    idle: { text: 'voice.panel.pushToTalk' },
    held: { modifier: 'talking', text: 'voice.panel.talking' },
  },
  pushToMute: {
    idle: { text: 'voice.panel.pushToMute' },
    held: { modifier: 'muting', text: 'voice.panel.keyMuting' },
    latched: { modifier: 'muting', text: 'voice.panel.keyLatched' },
  },
};

function Controls({ view }: { view: VoiceView }) {
  return (
    <div className="voice-panel__controls">
      <MuteButton view={view} />
      <DeafenButton deafened={view.selfDeaf} />
      <ShareButton view={view} />
      <CameraButton view={view} />
      <LeaveButton />
    </div>
  );
}

/**
 * Shows the voice view on the server the member is in voice on, going there first; or,
 * pressed, goes back to the chat there. It is pressed only on that server.
 */
function VoiceViewButton({ view, here }: { view: VoiceView; here: string }) {
  const { t } = useI18n();
  const { navigation } = useServices();
  const origin = view.channel?.origin ?? '';
  const shown = useSyncExternalStore(navigation.subscribe, () => navigation.voiceView(origin));
  const pressed = shown && here === origin;
  const open = () => {
    navigation.showServer(origin);
    navigation.showVoice(origin, !pressed);
  };
  return (
    <button
      type="button"
      className="button button--small voice-panel__view"
      aria-pressed={pressed}
      onClick={open}
    >
      <GridIcon />
      {t('voice.view.open')}
    </button>
  );
}

/** Mute, which deafening also shows; off for those who may only listen. */
export function MuteButton({ view }: { view: VoiceView }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const muted = view.selfMute || view.selfDeaf || view.listenOnly;
  const title = view.listenOnly
    ? t('voice.panel.listenOnly')
    : t(muted ? 'voice.panel.unmute' : 'voice.panel.mute');
  return (
    <Tooltip content={title}>
      <button
        type="button"
        className="icon-button voice-panel__button voice-panel__button--silence"
        aria-pressed={muted}
        aria-label={t('voice.panel.mute')}
        disabled={view.listenOnly}
        onClick={() => voice.setMute(!muted)}
      >
        {muted ? <MicrophoneOffIcon /> : <MicrophoneIcon />}
      </button>
    </Tooltip>
  );
}

export function DeafenButton({ deafened }: { deafened: boolean }) {
  const { t } = useI18n();
  const { voice } = useServices();
  return (
    <Tooltip content={t(deafened ? 'voice.panel.undeafen' : 'voice.panel.deafen')}>
      <button
        type="button"
        className="icon-button voice-panel__button voice-panel__button--silence"
        aria-pressed={deafened}
        aria-label={t('voice.panel.deafen')}
        onClick={() => voice.setDeaf(!deafened)}
      >
        {deafened ? <HeadphonesOffIcon /> : <HeadphonesIcon />}
      </button>
    </Tooltip>
  );
}

/** Leave voice: in the danger colour, apart from the switches. */
export function LeaveButton() {
  const { t } = useI18n();
  const { voice } = useServices();
  const leave = () => {
    voice.leave().catch((error: unknown) => console.error('Could not leave voice', error));
  };
  return (
    <Tooltip content={t('voice.panel.leave')}>
      <button
        type="button"
        className="icon-button voice-panel__button voice-panel__leave"
        aria-label={t('voice.panel.leave')}
        onClick={leave}
      >
        <LeaveIcon />
      </button>
    </Tooltip>
  );
}

function ProblemNote({ problem }: { problem: VoiceProblem }) {
  const { t } = useI18n();
  const { voice } = useServices();
  return (
    <p className="note note--error voice-panel__problem" role="alert">
      {problemText(t, problem)}{' '}
      {problem === 'blurUnavailable' || problem === 'blurFailed' ? <TurnOffBlurButton /> : null}
      <button type="button" className="text-button" onClick={() => voice.dismiss()}>
        {t('voice.panel.dismiss')}
      </button>
    </p>
  );
}

/** What went wrong with voice, in words. */
export function problemText(t: Translate, problem: VoiceProblem): string {
  if (typeof problem === 'string') {
    return t(`voice.problem.${problem}`);
  }
  if ('appAudio' in problem) {
    return t(`voice.problem.appAudio.${problem.appAudio}`);
  }
  if ('share' in problem) {
    return t(`voice.problem.share.${problem.share}`);
  }
  if (problem.refused.reason === 'feature_disabled') {
    return t('voice.problem.feature_disabled');
  }
  return t('voice.problem.refused', { reason: failureMessage(t, problem.refused) });
}
