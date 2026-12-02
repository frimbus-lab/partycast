// A voice session joined to a channel over a fake room, its picker and its clock the
// test's to drive.

import type { VoiceToken } from '@partycast/protocol';
import { vi } from 'vitest';

import { DEFAULT_SETTINGS } from '../../shared/settings';
import { Listeners } from '../app/listeners';
import type { CapturePort } from '../voice/share-control';
import { type VoiceServer, VoiceSession } from '../voice/voice-session';
import { FakeAppSound } from './app-sound';
import { FakeClock } from './clock';
import { FakeMedia } from './media';
import { FakeRooms } from './voice-room';

export const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const ALL: VoiceToken['sources'] = ['microphone', 'screenShare', 'screenShareAudio'];

function server(sources: VoiceToken['sources']): VoiceServer {
  return {
    server: { origin: 'https://amigos.example.com', fingerprint: 'pc1-x' },
    mediaUrl: 'https://amigos.example.com',
    voiceToken: () => Promise.resolve({ ok: true, value: { token: 'lk', sources } }),
    setVoice: vi.fn(),
    voiceWithdrawn: vi.fn(),
  };
}

/** A session in voice channel 7, allowed `sources`; the picker shares with sound. */
export async function inVoice(sources: VoiceToken['sources'] = ALL) {
  const rooms = new FakeRooms();
  const listeners = new Listeners();
  const settings = { get: () => DEFAULT_SETTINGS, subscribe: listeners.add };
  const capture = {
    pick: vi.fn<CapturePort['pick']>(() =>
      Promise.resolve({ ok: true, audio: 'system', quality: 'standard' }),
    ),
    cancel: vi.fn<CapturePort['cancel']>(() => Promise.resolve()),
  };
  const clock = new FakeClock();
  const appSound = new FakeAppSound();
  const session = new VoiceSession({
    createRoom: rooms.create,
    media: new FakeMedia(),
    settings,
    capture,
    clock,
    appSound,
  });
  const join = () => session.join(server(sources), 7);
  await join();
  await tick();
  return { session, capture, rooms, room: rooms.last, clock, join, appSound };
}
