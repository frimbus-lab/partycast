// Who is in which voice channel, as the server says (docs/spec/voice.md §3): `ready.voice`
// lists everyone, then `voiceJoined`, `voiceUpdated` and `voiceLeft` change it. A member
// is in one voice channel at a time, so a `voiceJoined` elsewhere moves them. Server data
// is untrusted: a voice state that does not have the shape the spec gives is ignored.

import type { VoiceState } from '@partycast/protocol';

/** Member id → their voice state. */
export type VoiceStates = ReadonlyMap<number, VoiceState>;

export const NO_VOICE: VoiceStates = new Map();

const isId = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0;

/** A count of guests: a whole number, not negative (voice.md §8). */
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

/**
 * `value` as a voice state, if it is one; flags that are not `true` read as `false`, and a
 * `webGuests` that is not a count reads as absent: no watch link.
 */
export function decodeVoiceState(value: unknown): VoiceState | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const { memberId, channelId, selfMute, selfDeaf, video, screen, webGuests } = value as Record<
    string,
    unknown
  >;
  if (!isId(memberId) || !isId(channelId)) {
    return undefined;
  }
  return {
    memberId,
    channelId,
    selfMute: selfMute === true,
    selfDeaf: selfDeaf === true,
    video: video === true,
    screen: screen === true,
    ...(isCount(webGuests) ? { webGuests } : {}),
  };
}

/** Everyone `ready` lists; a server without voice lists no one. */
export function voiceFromReady(listed: readonly unknown[] | undefined): VoiceStates {
  const states = (listed ?? []).flatMap((value) => decodeVoiceState(value) ?? []);
  return new Map(states.map((state) => [state.memberId, state]));
}

/** A member entered a channel or changed within it. */
export function withVoiceState(voice: VoiceStates, value: unknown): VoiceStates {
  const state = decodeVoiceState(value);
  return state ? new Map(voice).set(state.memberId, state) : voice;
}

/** A member left `channelId`; a later join elsewhere is kept. */
export function withoutVoiceState(
  voice: VoiceStates,
  memberId: unknown,
  channelId: unknown,
): VoiceStates {
  const current = isId(memberId) ? voice.get(memberId) : undefined;
  if (!current || current.channelId !== channelId) {
    return voice;
  }
  const next = new Map(voice);
  next.delete(current.memberId);
  return next;
}

/** A deleted channel leaves no one in it. */
export function withoutVoiceChannel(voice: VoiceStates, channelId: number): VoiceStates {
  const kept = [...voice.values()].filter((state) => state.channelId !== channelId);
  return kept.length === voice.size ? voice : new Map(kept.map((s) => [s.memberId, s]));
}

/** Who is in `channelId`, by member id. */
export function inChannel(voice: VoiceStates, channelId: number): VoiceState[] {
  return [...voice.values()]
    .filter((state) => state.channelId === channelId)
    .sort((a, b) => a.memberId - b.memberId);
}
