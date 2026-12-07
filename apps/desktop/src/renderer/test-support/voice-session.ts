// A voice session joined to a channel over a fake room, its picker, its clock, its voice
// settings, one application's sound and its watch links' rooms the test's to drive.

import type { VoiceToken, WatchLink } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { type Mock, vi } from 'vitest';

import type { DeviceSettings } from '../../shared/devices';
import { DEFAULT_SETTINGS, type VoiceSettings } from '../../shared/settings';
import { Listeners } from '../app/listeners';
import { type VoiceServer, VoiceSession } from '../voice/voice-session';
import { FakeAppSound } from './app-sound';
import { FakeCapture } from './capture';
import { FakeClock } from './clock';
import { FakeMedia } from './media';
import { FakeRooms } from './voice-room';
import { FakeWatchRooms } from './watch-room';

export const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const ALL: VoiceToken['sources'] = ['microphone', 'screenShare', 'screenShareAudio'];

/** The server of the tests: a voice server whose watch-link calls a test can answer. */
export interface TestVoiceServer extends VoiceServer {
  readonly createWatchLink: Mock<VoiceServer['createWatchLink']>;
  readonly endWatchLink: Mock<VoiceServer['endWatchLink']>;
}

/** A watch link as the server creates it, publishing `sources` there. */
export function watchLinkOf(sources: VoiceToken['sources'] = ALL, id = 21): WatchLink {
  return build('WatchLink', { id, publish: build('VoiceToken', { sources }) });
}

function server(sources: VoiceToken['sources']): TestVoiceServer {
  let next = 20;
  return {
    server: { origin: 'https://amigos.example.com', fingerprint: 'pc1-x' },
    mediaUrl: 'https://amigos.example.com',
    voiceToken: () => Promise.resolve({ ok: true, value: { token: 'lk', sources } }),
    setVoice: vi.fn(),
    voiceWithdrawn: vi.fn(),
    createWatchLink: vi.fn(() =>
      Promise.resolve({ ok: true, value: watchLinkOf(sources, ++next) }),
    ),
    endWatchLink: vi.fn(() => Promise.resolve({ ok: true, value: null })),
  };
}

/** A session in voice channel 7, allowed `sources`; the picker shares with sound. */
export async function inVoice(sources: VoiceToken['sources'] = ALL) {
  const rooms = new FakeRooms();
  const listeners = new Listeners();
  let current = DEFAULT_SETTINGS;
  const settings = { get: () => current, subscribe: listeners.add };
  const setVoice = (voice: Partial<VoiceSettings>) => {
    current = { ...current, voice: { ...current.voice, ...voice } };
    listeners.emit();
  };
  /** Chooses devices in the settings, as the device settings do. */
  const setDevices = (devices: Partial<DeviceSettings>) => {
    current = { ...current, devices: { ...current.devices, ...devices } };
    listeners.emit();
  };
  const media = new FakeMedia();
  const capture = new FakeCapture();
  const clock = new FakeClock();
  const appSound = new FakeAppSound();
  const watchRooms = new FakeWatchRooms();
  const session = new VoiceSession({
    createRoom: rooms.create,
    createWatchRoom: watchRooms.create,
    media,
    settings,
    capture,
    clock,
    appSound,
  });
  const joined = server(sources);
  const join = () => session.join(joined, 7);
  await join();
  await tick();
  const room = rooms.last;
  return {
    session,
    capture,
    rooms,
    room,
    clock,
    join,
    appSound,
    setVoice,
    setDevices,
    media,
    watchRooms,
    server: joined,
  };
}
