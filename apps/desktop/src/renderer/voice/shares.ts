// Screen shares in a voice session: the member's own, its quality presets (media policy:
// 8, 12 and 20 Mbps, changeable while live), and the shares of others they watch, tiled
// or one focused.

import type { VoiceToken } from '@partycast/protocol';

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

/** The screen shares of others in the channel, and those the member watches. */
export interface WatchView {
  /** Member ids sharing a screen now, as LiveKit reports their tracks. */
  readonly sharing: ReadonlySet<number>;
  /** Member ids watched, in the order the member chose them. */
  readonly watching: readonly number[];
  /** The one watched share shown large, if any; the others are tiles. */
  readonly focused: number | undefined;
}

export const NO_SHARE: ShareView = {
  allowed: false,
  audioAllowed: false,
  state: 'off',
  audio: false,
  quality: 'standard',
};

export const NO_WATCH: WatchView = { sharing: new Set(), watching: [], focused: undefined };

/** What a token lets the member share. */
export function shareAllowed({ sources }: Pick<VoiceToken, 'sources'>) {
  const listed = Array.isArray(sources) ? sources : [];
  return {
    allowed: listed.includes('screenShare'),
    audioAllowed: listed.includes('screenShareAudio'),
  };
}

/** Who shares now; watching a share that ended stops. */
export function withSharing(watch: WatchView, sharing: ReadonlySet<number>): WatchView {
  const watching = watch.watching.filter((id) => sharing.has(id));
  const focused =
    watch.focused !== undefined && sharing.has(watch.focused) ? watch.focused : undefined;
  return { sharing, watching, focused };
}

/** Starts or stops watching `memberId`'s share; one not shared cannot be watched. */
export function withWatching(watch: WatchView, memberId: number, on: boolean): WatchView {
  const others = watch.watching.filter((id) => id !== memberId);
  if (on && watch.sharing.has(memberId)) {
    return { ...watch, watching: [...others, memberId] };
  }
  const focused = watch.focused === memberId ? undefined : watch.focused;
  return { ...watch, watching: others, focused };
}

/** Shows `memberId`'s share large, watching it, or all as tiles with `undefined`. */
export function withFocus(watch: WatchView, memberId: number | undefined): WatchView {
  if (memberId === undefined) {
    return { ...watch, focused: undefined };
  }
  const watched = withWatching(watch, memberId, true);
  return watched.watching.includes(memberId) ? { ...watched, focused: memberId } : watch;
}
