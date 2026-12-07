// What the voice session is and shows: its ports, its phases and problems, and the view
// the voice panel, the channel list and the screen shares read (voice-session.ts).

import type { VoiceToken, WatchLink } from '@partycast/protocol';
import type { ServerFailure } from '../../shared/servers';
import type { InputMode, Settings } from '../../shared/settings';
import type { Clock } from '../connection/ports';
import type { RestResult } from '../connection/rest';
import type { VoiceSwitches } from '../connection/standing';
import type { MediaPort } from '../devices/media';
import type { AppSoundFailure, AppSoundPort } from './app-audio/app-sound';
import { type CameraProblem, type CameraView, NO_CAMERA } from './camera-control';
import type { Quality, RoomEnd, RoomFactory } from './room';
import type { CapturePort } from './share-control';
import type { ShareProblem } from './share-failure';
import { NO_SHARE, type ShareView } from './shares';
import { NO_WATCH, type WatchView } from './videos';
import type { WatchRoomFactory } from './watch-link/watch-room';

/** What a voice session needs from a server's connection. */
export interface VoiceServer {
  readonly server: { readonly origin: string; readonly fingerprint: string };
  /** Where the room is reached: the server's LiveKit URL, or its origin. */
  readonly mediaUrl: string;
  voiceToken(channelId: number): Promise<RestResult<Pick<VoiceToken, 'token' | 'sources'>>>;
  setVoice(switches: VoiceSwitches | undefined): void;
  /** The server refused with `feature_disabled`. */
  voiceWithdrawn(): void;
  /** Creates the member's watch link, ending any earlier one (voice.md §8). */
  createWatchLink(): Promise<RestResult<WatchLink>>;
  /** Ends the member's watch link `id`: `not_found` when it had ended already. */
  endWatchLink(id: number): Promise<RestResult<unknown>>;
}

/** The settings, as the settings client offers them. */
export interface VoiceSettingsSource {
  get(): Settings;
  subscribe(listener: () => void): () => void;
}

export interface VoiceDeps {
  readonly createRoom: RoomFactory;
  readonly media: MediaPort;
  readonly settings: VoiceSettingsSource;
  /** The main process's share picker. */
  readonly capture: CapturePort;
  /** Time, for how long a watched video waits for its member; the browser's if absent. */
  readonly clock?: Clock;
  /** One application's sound, for a window shared with it (ADR 0027). */
  readonly appSound: AppSoundPort;
  /** The second LiveKit connection of a watch link, for browser guests (voice.md §8). */
  readonly createWatchRoom: WatchRoomFactory;
}

export type VoicePhase = 'idle' | 'joining' | 'connected' | 'reconnecting';

/** Why voice stopped or the microphone is off; shown until dismissed. */
export type VoiceProblem =
  | RoomEnd
  /** The media server could not be reached. */
  | 'media_unreachable'
  /** There was nothing to share. */
  | 'nothingToShare'
  /** The screen share did not start, and the picker could not say why (ADR 0036). */
  | { readonly share: ShareProblem }
  | CameraProblem
  /** The microphone could not be opened: refused, or missing. */
  | 'microphone'
  /** One application's sound could not be shared, or stopped; the share goes on without it. */
  | { readonly appAudio: AppSoundFailure }
  /** The server refused the token, or could not be asked for one. */
  | { readonly refused: ServerFailure };

export type KeyMuting = 'held' | 'latched' | false;

export interface VoiceView {
  readonly phase: VoicePhase;
  /** The channel joined or being joined. */
  readonly channel: { readonly origin: string; readonly channelId: number } | undefined;
  readonly selfMute: boolean;
  readonly selfDeaf: boolean;
  /** The token does not let the member publish their microphone: they only listen. */
  readonly listenOnly: boolean;
  /**
   * In push-to-talk, the key holds the microphone open: it is held, or was let go less
   * than the release delay ago.
   */
  readonly talking: boolean;
  /**
   * In push-to-mute, what keeps the microphone closed: the key `held`; or `latched`, the
   * key was held when PartyCast stopped seeing it (it lost focus), so the mute stays until
   * the key is next seen going up. A mute control fails closed.
   */
  readonly keyMuting: KeyMuting;
  /** Member ids speaking now in the channel, the member's own included. */
  readonly speaking: ReadonlySet<number>;
  readonly quality: Quality;
  readonly problem: VoiceProblem | undefined;
  readonly share: ShareView;
  readonly camera: CameraView;
  readonly watch: WatchView;
}

export const IDLE: VoiceView = {
  phase: 'idle',
  channel: undefined,
  selfMute: false,
  selfDeaf: false,
  listenOnly: false,
  talking: false,
  keyMuting: false,
  speaking: new Set(),
  quality: 'unknown',
  problem: undefined,
  share: NO_SHARE,
  camera: NO_CAMERA,
  watch: NO_WATCH,
};

/**
 * Whether the microphone is open in `view`: connected, allowed to speak, neither muted
 * nor deafened, and, with push-to-talk, while the key holds it open, or with push-to-mute,
 * while the key is not held. The voice session opens it exactly then, and the tray shows
 * it live (ADR 0014).
 */
export function microphoneOpen(view: VoiceView, inputMode: InputMode): boolean {
  const { phase, selfMute, selfDeaf, listenOnly } = view;
  const live = phase === 'connected' || phase === 'reconnecting';
  return live && !listenOnly && !selfMute && !selfDeaf && keyAllows(view, inputMode);
}

/** Whether the push-to-talk key, or the push-to-mute key, lets the microphone open. */
function keyAllows(view: VoiceView, inputMode: InputMode): boolean {
  if (inputMode === 'pushToTalk') {
    return view.talking;
  }
  return inputMode !== 'pushToMute' || !view.keyMuting;
}
