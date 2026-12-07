// A share with one application's sound (ADR 0027), through the voice session: the
// picture is captured without the computer's sound, the window's sound follows it, and
// when that sound fails the share goes on with its picture alone, saying why.

import type { VoiceToken } from '@partycast/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { PickResult } from '../../shared/capture';
import { DEFAULT_SETTINGS } from '../../shared/settings';
import { Listeners } from '../app/listeners';
import { FakeAppSound } from '../test-support/app-sound';
import { FakeCapture } from '../test-support/capture';
import { FakeMedia } from '../test-support/media';
import { FakeRooms } from '../test-support/voice-room';
import { NO_WATCH_LINKS, noWatchRoom } from '../test-support/watch-room';
import type { AppSoundStart } from './app-audio/app-sound';
import { VoiceSession } from './voice-session';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const SOURCES: VoiceToken['sources'] = ['microphone', 'screenShare', 'screenShareAudio'];
const APP: PickResult = { ok: true, audio: 'app', quality: 'standard', app: 'Hades II' };

async function sharingApp(result?: () => Promise<AppSoundStart>) {
  const rooms = new FakeRooms();
  const listeners = new Listeners();
  const capture = new FakeCapture();
  capture.pick.mockResolvedValue(APP);
  const appSound = new FakeAppSound();
  if (result) {
    appSound.result = result;
  }
  const session = new VoiceSession({
    createRoom: rooms.create,
    createWatchRoom: noWatchRoom,
    media: new FakeMedia(),
    settings: { get: () => DEFAULT_SETTINGS, subscribe: listeners.add },
    capture,
    appSound,
  });
  await session.join(
    {
      server: { origin: 'https://amigos.example.com', fingerprint: 'pc1-x' },
      mediaUrl: 'https://amigos.example.com',
      voiceToken: () => Promise.resolve({ ok: true, value: { token: 'lk', sources: SOURCES } }),
      setVoice: vi.fn(),
      voiceWithdrawn: vi.fn(),
      ...NO_WATCH_LINKS,
    },
    7,
  );
  await tick();
  return { session, appSound, room: rooms.last };
}

describe('sharing one application’s sound', () => {
  it('shares the picture without the computer’s sound, then the window’s own', async () => {
    const { session, appSound, room } = await sharingApp();
    await session.share();
    expect(room.setScreenShare).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));
    expect(appSound.start).toHaveBeenCalledOnce();
    expect(room.setShareSound).toHaveBeenCalledWith({ kind: 'audio' });
    expect(session.getView().share).toMatchObject({ state: 'on', audio: 'app', app: 'Hades II' });
    expect(session.getView().problem).toBeUndefined();
  });

  it('goes on with the picture alone, saying why, when the sound cannot start', async () => {
    const { session, room } = await sharingApp(() =>
      Promise.resolve({ ok: false, reason: 'accessDenied' }),
    );
    await session.share();
    expect(room.setShareSound).not.toHaveBeenCalled();
    expect(session.getView().share).toMatchObject({ state: 'on', audio: 'none' });
    expect(session.getView().problem).toEqual({ appAudio: 'accessDenied' });
  });

  it('takes the sound down, and keeps the picture, when it fails while live', async () => {
    const { session, appSound, room } = await sharingApp();
    await session.share();
    appSound.report({ state: 'running' });
    appSound.report({ state: 'failed', reason: 'targetExited' });
    expect(room.setShareSound).toHaveBeenLastCalledWith(undefined);
    expect(appSound.stop).toHaveBeenCalled();
    expect(session.getView().share).toMatchObject({ state: 'on', audio: 'none', app: undefined });
    expect(session.getView().problem).toEqual({ appAudio: 'targetExited' });
  });

  it('says so when the sound’s track cannot be published', async () => {
    const { session, room } = await sharingApp();
    room.soundResult = () => Promise.reject(new Error('refused'));
    await session.share();
    expect(session.getView().share).toMatchObject({ state: 'on', audio: 'none' });
    expect(session.getView().problem).toEqual({ appAudio: 'crashed' });
  });

  it('stops the sound with the share, and ignores what is said about it after', async () => {
    const { session, appSound } = await sharingApp();
    await session.share();
    await session.stopSharing();
    expect(appSound.stop).toHaveBeenCalledOnce();
    appSound.report({ state: 'failed', reason: 'crashed' });
    expect(session.getView().problem).toBeUndefined();
  });

  it('stops the sound when the shared window goes', async () => {
    const { session, appSound, room } = await sharingApp();
    await session.share();
    room.events.sharing(false);
    expect(appSound.stop).toHaveBeenCalledOnce();
    expect(session.getView().share).toMatchObject({ state: 'off', audio: 'none' });
  });

  it('publishes no sound for a share stopped while its sound started', async () => {
    let started: (result: AppSoundStart) => void = () => undefined;
    const { session, room } = await sharingApp(() => new Promise((resolve) => (started = resolve)));
    const sharing = session.share();
    await vi.waitFor(() => expect(room.setScreenShare).toHaveBeenCalled());
    await tick();
    await session.stopSharing();
    started({ ok: true, track: { kind: 'audio' } as MediaStreamTrack });
    await sharing;
    expect(room.setShareSound).not.toHaveBeenCalled();
    expect(session.getView().share.state).toBe('off');
  });
});
