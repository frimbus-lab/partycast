// A voice session sharing a screen, for the watch link's tests: the share's capture
// tracks as the voice room reports them, the picker's choice of sound, and a link made
// live in one step.

import type { VoiceToken } from '@partycast/protocol';
import type { PickResult } from '../../shared/capture';
import type { WatchLinkControl } from '../voice/watch-link/watch-link-control';
import { inVoice, tick } from './voice-session';

export const VIDEO = { kind: 'video', id: 'share-picture' } as unknown as MediaStreamTrack;
export const SOUND = { kind: 'audio', id: 'share-sound' } as unknown as MediaStreamTrack;

export const ALL: VoiceToken['sources'] = ['microphone', 'screenShare', 'screenShareAudio'];

export interface SharingOptions {
  readonly sources?: VoiceToken['sources'];
  /** What the picker answers: the whole computer's sound by default. */
  readonly pick?: Extract<PickResult, { ok: true }>;
}

/** A session in voice, sharing its screen with the sound the picker chose. */
export async function sharing({ sources = ALL, pick }: SharingOptions = {}) {
  const voice = await inVoice(sources);
  const chosen = pick ?? { ok: true, audio: 'system', quality: 'standard' };
  voice.room.tracks = { video: VIDEO, ...(chosen.audio === 'none' ? {} : { audio: SOUND }) };
  voice.capture.pick.mockResolvedValue(chosen);
  await voice.session.share();
  await tick();
  return voice;
}

/** A session sharing with a live watch link; `watch` is the link's room. */
export async function withLiveLink(options: SharingOptions = {}) {
  const voice = await sharing(options);
  await voice.session.watchLink.create();
  await tick();
  return { ...voice, link: voice.session.watchLink, watch: voice.watchRooms.last };
}

/** The live link, or a failure that names what the link is instead. */
export function liveLink(control: WatchLinkControl) {
  const { link } = control.getView();
  if (link.state !== 'live') {
    throw new Error(`The link is ${link.state}, not live`);
  }
  return link;
}
