// What the member's watch link is and shows (watch-link-control.ts): the choices made
// before creating it, the link while it lives with who watches, and how it ended.
//
// The link's address carries its code, a secret that lets anyone watch: it lives here, in
// memory, only while the link does, and is never written to the settings, a log or
// anything kept.

import type { ShareAudio } from '../../../shared/app-audio';
import type { ServerFailure } from '../../../shared/servers';
import type { Guest } from './watch-room';

/** What guests receive, chosen in the invitation before the link is created. */
export interface WatchChoices {
  /** Guests hear the member's microphone, while it is open in voice. On by default. */
  readonly microphone: boolean;
  /** Guests get the share's own quality rather than 720p at 30. Off by default. */
  readonly fullQuality: boolean;
  /** Guests hear one application's sound, when the share carries it. On by default. */
  readonly appSound: boolean;
  /**
   * Guests hear the whole computer's sound, when the share carries it. Off by default, and
   * off again for every new link: on Windows it carries the voice call (ADR 0027).
   */
  readonly computerSound: boolean;
}

export const DEFAULT_CHOICES: WatchChoices = {
  microphone: true,
  fullQuality: false,
  appSound: true,
  computerSound: false,
};

/** The link while it lives. */
export interface LiveLink {
  readonly id: number;
  /** `<origin>/watch#<code>`: the secret. Shown and copied, never logged or kept. */
  readonly url: string;
  readonly maxGuests: number;
  readonly guests: readonly Guest[];
  /** LiveKit is restoring the watch room's connection; guests may see the picture freeze. */
  readonly reconnecting: boolean;
  /** The link's token lets the member publish their microphone there. */
  readonly microphoneAllowed: boolean;
}

/**
 * Why a link ended: the member stopped it; the server ended it (it expired, or the member
 * lost the right to share); or the watch room's connection could not be restored.
 */
export type WatchEnd = 'stopped' | 'ended' | 'lost';

/** Why a link could not be created or published. */
export type WatchFailure =
  | { readonly refused: ServerFailure }
  /** The watch room could not be reached, or the share could not be published there. */
  | 'unreachable';

export type WatchLinkState =
  | { readonly state: 'off' }
  | { readonly state: 'creating' }
  | ({ readonly state: 'live' } & LiveLink)
  | { readonly state: 'ended'; readonly end: WatchEnd }
  | { readonly state: 'failed'; readonly failure: WatchFailure };

export interface WatchLinkView {
  readonly link: WatchLinkState;
  readonly choices: WatchChoices;
}

export const NO_WATCH_LINK: WatchLinkView = { link: { state: 'off' }, choices: DEFAULT_CHOICES };

/**
 * Whether guests hear the share's sound: one application's unless the member turned it
 * off; the whole computer's only when they turned it on. Fails closed: a share whose sound
 * is not known to be one of those two is not heard.
 */
export function guestsHearSound(audio: ShareAudio, choices: WatchChoices): boolean {
  if (audio === 'app') {
    return choices.appSound;
  }
  return audio === 'system' && choices.computerSound;
}

/** The address guests open: the code in the fragment, which browsers never send. */
export function watchUrl(origin: string, code: string): string {
  return `${origin}/watch#${code}`;
}
