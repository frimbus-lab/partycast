import type { VoiceToken } from '@partycast/protocol';
import { describe, expect, it, vi } from 'vitest';

import type { PickResult } from '../../shared/capture';
import { DEFAULT_SETTINGS } from '../../shared/settings';
import { Listeners } from '../app/listeners';
import { FakeMedia } from '../test-support/media';
import { FakeRooms } from '../test-support/voice-room';
import type { CapturePort } from './share-control';
import { SHARE_PRESETS } from './shares';
import { type VoiceServer, VoiceSession } from './voice-session';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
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

async function inVoice(sources: VoiceToken['sources'] = ALL) {
  const rooms = new FakeRooms();
  const listeners = new Listeners();
  const settings = { get: () => DEFAULT_SETTINGS, subscribe: listeners.add };
  const capture = {
    pick: vi.fn<CapturePort['pick']>(() =>
      Promise.resolve({ ok: true, audio: true, quality: 'standard' }),
    ),
    cancel: vi.fn<CapturePort['cancel']>(() => Promise.resolve()),
  };
  const session = new VoiceSession({
    createRoom: rooms.create,
    media: new FakeMedia(),
    settings,
    capture,
  });
  await session.join(server(sources), 7);
  await tick();
  return { session, capture, rooms, room: rooms.last };
}

describe('sharing a screen', () => {
  it('asks the picker, then shares the choice at the preset chosen there', async () => {
    const { session, capture, room } = await inVoice();
    expect(session.getView().share).toMatchObject({ allowed: true, audioAllowed: true });
    await session.share();
    expect(capture.pick).toHaveBeenCalledWith({ audio: true });
    expect(room.setScreenShare).toHaveBeenCalledWith({
      audio: true,
      preset: { bitrate: 8_000_000, width: 1920, height: 1080, frameRate: 60 },
    });
    expect(session.getView().share).toMatchObject({ state: 'on', audio: true });
    room.events.sharing(true);
    expect(session.getView().share.state).toBe('on');
  });

  it('shares nothing a token does not allow, and asks for audio only when it may', async () => {
    const none = await inVoice(['microphone']);
    await none.session.share();
    expect(none.capture.pick).not.toHaveBeenCalled();
    const silent = await inVoice(['microphone', 'screenShare']);
    await silent.session.share();
    expect(silent.capture.pick).toHaveBeenCalledWith({ audio: false });
  });

  it('shares nothing when the picker is cancelled, and says when there was nothing to share', async () => {
    const answers: PickResult[] = [
      { ok: false, reason: 'cancelled' },
      { ok: false, reason: 'unavailable' },
    ];
    const { session, capture, room } = await inVoice();
    for (const answer of answers) {
      capture.pick.mockResolvedValueOnce(answer);
      await session.share();
    }
    expect(room.setScreenShare).not.toHaveBeenCalled();
    expect(session.getView()).toMatchObject({ share: { state: 'off' }, problem: 'nothingToShare' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    capture.pick.mockRejectedValueOnce(new Error('no bridge'));
    await session.share();
    expect(session.getView().share.state).toBe('off');
  });

  it('says when the share could not start', async () => {
    const { session, room } = await inVoice();
    room.shareResult = () => Promise.reject(new DOMException('gone', 'NotReadableError'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await session.share();
    expect(session.getView()).toMatchObject({ share: { state: 'off' }, problem: 'share' });
  });

  it('stops when asked, or when its source goes away', async () => {
    const { session, room } = await inVoice();
    await session.share();
    room.events.sharing(false);
    expect(session.getView().share).toMatchObject({ state: 'off', audio: false });
    await session.share();
    await session.stopSharing();
    expect(room.setScreenShare).toHaveBeenLastCalledWith(undefined);
    expect(session.getView().share.state).toBe('off');
  });

  it('shares at the quality chosen in the picker, changes it live, and keeps it', async () => {
    const { session, room, capture } = await inVoice();
    capture.pick.mockResolvedValueOnce({ ok: true, audio: false, quality: 'high' });
    session.setShareQuality('standard');
    expect(room.setShareBitrate).not.toHaveBeenCalled();
    await session.share();
    expect(room.setScreenShare).toHaveBeenCalledWith({ audio: false, preset: SHARE_PRESETS.high });
    expect(session.getView().share.quality).toBe('high');
    session.setShareQuality('highest');
    expect(room.setShareBitrate).toHaveBeenCalledWith(SHARE_PRESETS.highest.bitrate);
    await session.leave();
    expect(session.getView().share).toMatchObject({
      state: 'off',
      allowed: false,
      quality: 'highest',
    });
  });

  it('drops a share whose room was left while the picker was open', async () => {
    const { session, capture, room } = await inVoice();
    let answer: (result: PickResult) => void = () => undefined;
    capture.pick.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const sharing = session.share();
    await session.leave();
    answer({ ok: true, audio: false, quality: 'standard' });
    await sharing;
    expect(room.setScreenShare).not.toHaveBeenCalled();
  });
});

describe('a share and its picker, as things change', () => {
  /** A share whose picker the test answers. */
  async function picking() {
    const parts = await inVoice();
    let answer: (result: PickResult) => void = () => undefined;
    parts.capture.pick.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const sharing = parts.session.share();
    await tick();
    return { ...parts, sharing, answer };
  }

  it('publishes nothing when stopped while the picker is open, and closes the picker', async () => {
    const { session, capture, room, sharing, answer } = await picking();
    expect(session.getView().share.state).toBe('starting');
    await session.stopSharing();
    expect(capture.cancel).toHaveBeenCalled();
    answer({ ok: true, audio: false, quality: 'standard' });
    await sharing;
    expect(room.setScreenShare.mock.calls).toEqual([[undefined]]);
    expect(session.getView().share.state).toBe('off');
  });

  it('takes a share down again when it was stopped while it published', async () => {
    const { session, room } = await inVoice();
    let published: () => void = () => undefined;
    room.shareResult = () => new Promise((resolve) => (published = resolve));
    const sharing = session.share();
    await tick();
    await session.stopSharing();
    published();
    await sharing;
    expect(room.setScreenShare).toHaveBeenLastCalledWith(undefined);
    expect(session.getView().share.state).toBe('off');
  });

  it('closes the picker when voice ends while it is open', async () => {
    const { session, capture, sharing, answer } = await picking();
    await session.leave();
    expect(capture.cancel).toHaveBeenCalled();
    answer({ ok: false, reason: 'cancelled' });
    await sharing;
  });

  it('shows a share LiveKit reports live again, as after a reconnect', async () => {
    const { session, room } = await inVoice();
    await session.share();
    room.events.sharing(false);
    room.events.sharing(true);
    expect(session.getView().share.state).toBe('on');
  });

  it('follows what the server lets the member share', async () => {
    const { session, room } = await inVoice();
    room.events.sources(['microphone']);
    expect(session.getView().share).toMatchObject({ allowed: false, audioAllowed: false });
    room.events.sources(['microphone', 'screenShare']);
    expect(session.getView().share).toMatchObject({ allowed: true, audioAllowed: false });
  });
});

describe('watching videos', () => {
  it('watches screens and cameras, focuses one, and shows each in a video element', async () => {
    const { session, room } = await inVoice();
    room.events.shares(['2', '3', 'agent']);
    room.events.cameras(['3']);
    expect([...session.getView().watch.available]).toEqual(['screen:2', 'screen:3', 'camera:3']);
    session.videos.watch('screen:2', true);
    session.videos.focus('camera:3');
    expect(session.getView().watch).toMatchObject({
      watching: ['screen:2', 'camera:3'],
      focused: 'camera:3',
    });
    const video = document.createElement('video');
    const stop = session.videos.show('camera:3', video);
    expect(room.shown.get('camera:3')).toBe(video);
    stop();
    expect(room.shown.has('camera:3')).toBe(false);
    room.events.cameras([]);
    expect(session.getView().watch).toMatchObject({ watching: ['screen:2'], focused: undefined });
    session.videos.watch('screen:2', false);
    expect(session.getView().watch.watching).toEqual([]);
    await session.leave();
    expect(session.videos.show('screen:2', video)).toBeTypeOf('function');
  });

  // LiveKit's order: everyone else leaves as the room reconnects; once connected, the
  // publications held back meanwhile come back in the same step.
  it('keeps the videos watched through a reconnect, in LiveKit’s order', async () => {
    const { session, room } = await inVoice();
    room.events.shares(['2', '3']);
    session.videos.watch('screen:2', true);
    session.videos.watch('screen:3', true);
    session.videos.focus('screen:3');
    room.events.state('reconnecting');
    room.events.shares([]);
    room.events.state('connected');
    room.events.shares(['2', '3']);
    await tick();
    expect(session.getView().watch).toMatchObject({
      watching: ['screen:2', 'screen:3'],
      focused: 'screen:3',
    });
  });

  it('lets go of the videos gone after a reconnect', async () => {
    const { session, room } = await inVoice();
    room.events.shares(['2', '3']);
    session.videos.watch('screen:2', true);
    session.videos.watch('screen:3', true);
    session.videos.focus('screen:3');
    room.events.state('reconnecting');
    room.events.shares([]);
    expect(session.getView().watch.watching).toEqual(['screen:2', 'screen:3']);
    room.events.state('connected');
    expect(session.getView().watch.watching).toEqual(['screen:2', 'screen:3']);
    room.events.shares(['2']);
    await tick();
    expect(session.getView().watch).toMatchObject({ watching: ['screen:2'], focused: undefined });
    room.events.shares([]);
    expect(session.getView().watch.watching).toEqual([]);
  });
});
