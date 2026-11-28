// Per-user volumes, kept in the settings by server fingerprint and member id (settings.ts):
// 100% is the default and is not stored, and the oldest are forgotten past the limit.

import {
  MAX_VOLUME,
  MAX_VOLUMES,
  MIN_VOLUME,
  type VoiceSettings,
  volumeKey,
} from '../../shared/settings';
import type { VoiceRoom } from './room';

export const DEFAULT_VOLUME = 100;

/** A member's volume on the server with `fingerprint`, in percent. */
export function volumeOf(voice: VoiceSettings, fingerprint: string, memberId: number): number {
  return voice.volumes[volumeKey(fingerprint, memberId)] ?? DEFAULT_VOLUME;
}

/** The volumes with one set to `percent`, rounded and within bounds. */
export function withVolume(
  volumes: Readonly<Record<string, number>>,
  key: string,
  percent: number,
): Record<string, number> {
  const value = Math.round(Math.min(MAX_VOLUME, Math.max(MIN_VOLUME, percent)));
  const { [key]: _, ...others } = volumes;
  if (value === DEFAULT_VOLUME) {
    return others;
  }
  const kept = Object.entries(others).slice(-(MAX_VOLUMES - 1));
  return { ...Object.fromEntries(kept), [key]: value };
}

/** Every member with a volume on the server with `fingerprint`, as identity and gain. */
export function gainsOn(voice: VoiceSettings, fingerprint: string): [string, number][] {
  const prefix = `${fingerprint}/`;
  return Object.entries(voice.volumes)
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, percent]) => [key.slice(prefix.length), percent / 100]);
}

/**
 * Plays each member at the volume `gains` gives, and those in `before` but no longer in
 * `gains` at 100%; returns the identities with a volume now.
 */
export function applyGains(
  room: Pick<VoiceRoom, 'setVolume'>,
  gains: readonly [string, number][],
  before: ReadonlySet<string>,
): Set<string> {
  const now = new Set(gains.map(([identity]) => identity));
  for (const identity of before) {
    if (!now.has(identity)) {
      room.setVolume(identity, 1);
    }
  }
  for (const [identity, gain] of gains) {
    room.setVolume(identity, gain);
  }
  return now;
}
