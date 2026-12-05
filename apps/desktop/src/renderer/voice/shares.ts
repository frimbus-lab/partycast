// The member's own screen share in a voice session, and its quality presets (media
// policy: 8, 12 and 20 Mbps, chosen in the picker and changeable while live). Others'
// shares are videos.ts's.

import type { VoiceToken } from '@partycast/protocol';

import type { ShareAudio } from '../../shared/app-audio';
import type { ShareQuality } from '../../shared/capture';
import type { ShareStrain } from './share-health';
import { mayPublish } from './sources';

export {
  isShareQuality,
  SHARE_PRESETS,
  SHARE_QUALITIES,
  type ShareQuality,
} from '../../shared/capture';

/** The most members of a voice channel showing a screen share at once (voice.md §5). */
export const MAX_SCREEN_SHARES = 4;

/** The member's own screen share. */
export interface ShareView {
  /** The token lets the member share a screen (voice.md §2, sources). */
  readonly allowed: boolean;
  /** The token lets them share its audio too. */
  readonly audioAllowed: boolean;
  /** `starting` from the picker until the share is published. */
  readonly state: 'off' | 'starting' | 'on';
  /** The sound the share carries: one application's, the computer's, or none. */
  readonly audio: ShareAudio;
  /** With `app` sound, the window whose sound it is. */
  readonly app: string | undefined;
  readonly quality: ShareQuality;
  /** While live, what strains it enough to tell the member (share-health.ts), if anything. */
  readonly health: ShareStrain | undefined;
}

export const NO_SHARE: ShareView = {
  allowed: false,
  audioAllowed: false,
  state: 'off',
  audio: 'none',
  app: undefined,
  quality: 'standard',
  health: undefined,
};

/** What a token lets the member share. */
export function shareAllowed(token: Pick<VoiceToken, 'sources'>) {
  return {
    allowed: mayPublish(token, 'screenShare'),
    audioAllowed: mayPublish(token, 'screenShareAudio'),
  };
}
