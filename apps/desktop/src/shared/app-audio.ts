// One application's sound, shared with a window (ADR 0027): captured by the capture
// helper the main process supervises, and played into the share's audio track in the
// app's window. The window can ask for the sound the person chose in the picker, never
// name what to capture.

/**
 * Whether the picker can offer a window's own sound: `available`; `notAllowed` when the
 * server does not let the member share audio; `unsupported` off Windows; `oldWindows`
 * before Windows 10 2004; `missing` when the capture helper is not installed.
 */
export type AppAudioSupport = 'available' | 'notAllowed' | 'unsupported' | 'oldWindows' | 'missing';

/** What the share sends with its picture: one application's sound, the system's, or none. */
export type ShareAudio = 'app' | 'system' | 'none';

export const SHARE_AUDIO: readonly ShareAudio[] = ['app', 'system', 'none'];

export const isShareAudio = (value: unknown): value is ShareAudio =>
  (SHARE_AUDIO as readonly unknown[]).includes(value);

/**
 * Why an application's sound could not be captured, or stopped: the helper's own
 * reasons (docs/spec/capture.md), and the main process's: `missing` helper, `crashed`
 * without a reason, `stalled` (silent for too long), or `protocol` (it said something
 * malformed, or sent sound faster than real time).
 */
export const APP_AUDIO_FAILURES = [
  'unsupported',
  'missing',
  'windowNotFound',
  'ownProcess',
  'accessDenied',
  'activationFailed',
  'streamFailed',
  'targetExited',
  'crashed',
  'stalled',
  'protocol',
] as const;

export type AppAudioFailure = (typeof APP_AUDIO_FAILURES)[number];

export const isAppAudioFailure = (value: unknown): value is AppAudioFailure =>
  (APP_AUDIO_FAILURES as readonly unknown[]).includes(value);

/** How the capture goes, as the main process tells the app's window. */
export type AppAudioStatus =
  | { readonly state: 'running' }
  | { readonly state: 'failed'; readonly reason: AppAudioFailure };

export function isAppAudioStatus(value: unknown): value is AppAudioStatus {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const status = value as Record<string, unknown>;
  return (
    (status.state === 'running' && Object.keys(status).length === 1) ||
    (status.state === 'failed' && isAppAudioFailure(status.reason))
  );
}

/** What opening the sound chosen in the picker came to: its port is on its way, or why not. */
export type AppAudioOpened =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'notChosen' | AppAudioFailure };

/**
 * One message on the sound's port: samples, 48 kHz stereo signed 16-bit interleaved,
 * starting `position` sample frames into the capture. `flags`: 1, a discontinuity
 * (start over); 2, silent.
 */
export interface AppAudioChunk {
  readonly position: number;
  readonly flags: number;
  readonly pcm: Uint8Array;
}

export const APP_AUDIO_SAMPLE_RATE = 48_000;
export const APP_AUDIO_CHANNELS = 2;
export const FLAG_DISCONTINUITY = 1;
export const FLAG_SILENT = 2;

/** The message the preload script posts to the window with the sound's port. */
export const APP_AUDIO_PORT_MESSAGE = 'partycast:app-audio-port';
