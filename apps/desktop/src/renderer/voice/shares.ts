// The member's own screen share in a voice session, and its quality presets (media
// policy: 8, 12 and 20 Mbps, changeable while live). Others' shares are videos.ts's.

import type { VoiceToken } from '@partycast/protocol';

import { mayPublish } from './sources';

/** The most members of a voice channel showing a screen share at once (voice.md §5). */
export const MAX_SCREEN_SHARES = 4;

export type ShareQuality = 'standard' | 'high' | 'highest';

export const SHARE_QUALITIES: readonly ShareQuality[] = ['standard', 'high', 'highest'];

export const isShareQuality = (value: string): value is ShareQuality =>
  (SHARE_QUALITIES as readonly string[]).includes(value);

/** Bits per second of each preset. */
export const SHARE_BITRATES: Readonly<Record<ShareQuality, number>> = {
  standard: 8_000_000,
  high: 12_000_000,
  highest: 20_000_000,
};

/** The member's own screen share. */
export interface ShareView {
  /** The token lets the member share a screen (voice.md §2, sources). */
  readonly allowed: boolean;
  /** The token lets them share its audio too. */
  readonly audioAllowed: boolean;
  /** `starting` from the picker until the share is published. */
  readonly state: 'off' | 'starting' | 'on';
  /** The share includes the computer's audio. */
  readonly audio: boolean;
  readonly quality: ShareQuality;
}

export const NO_SHARE: ShareView = {
  allowed: false,
  audioAllowed: false,
  state: 'off',
  audio: false,
  quality: 'standard',
};

/** What a token lets the member share. */
export function shareAllowed(token: Pick<VoiceToken, 'sources'>) {
  return {
    allowed: mayPublish(token, 'screenShare'),
    audioAllowed: mayPublish(token, 'screenShareAudio'),
  };
}
