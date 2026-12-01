import type { VoiceToken } from '@partycast/protocol';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Settings, volumeKey } from '../../shared/settings';
import { Listeners } from '../app/listeners';
import type { RestResult } from '../connection/rest';
import { FakeAppSound } from '../test-support/app-sound';
import { FakeMedia } from '../test-support/media';
import { FakeRooms } from '../test-support/voice-room';
import type { CapturePort } from './share-control';
import { type VoiceServer, VoiceSession } from './voice-session';

const FINGERPRINT = 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

class FakeSettings {
  private current: Settings = DEFAULT_SETTINGS;
  private readonly listeners = new Listeners();
  readonly get = () => this.current;
  readonly subscribe = this.listeners.add;

  set(change: Partial<Settings>): void {
    this.current = { ...this.current, ...change };
    this.listeners.emit();
  }
}

type TokenAnswer = RestResult<Pick<VoiceToken, 'token' | 'sources'>>;

function fakeServer(origin = 'https://amigos.example.com') {
  let answer: TokenAnswer = { ok: true, value: { token: 'lk-token', sources: ['microphone'] } };
  const server = {
    server: { origin, fingerprint: FINGERPRINT },
    mediaUrl: origin,
    voiceToken: vi.fn<VoiceServer['voiceToken']>(() => Promise.resolve(answer)),
    setVoice: vi.fn<VoiceServer['setVoice']>(),
    voiceWithdrawn: vi.fn<VoiceServer['voiceWithdrawn']>(),
    answer: (next: TokenAnswer) => {
      answer = next;
    },
  };
  return server;
}

/** A promise and the function that settles it, for a test to decide when. */
function deferred<T = void>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function setup() {
  const rooms = new FakeRooms();
  const media = new FakeMedia();
  const settings = new FakeSettings();
  const capture = {
    pick: vi.fn<CapturePort['pick']>(() =>
      Promise.resolve({ ok: true, audio: 'system', quality: 'standard' }),
    ),
    cancel: vi.fn<CapturePort['cancel']>(() => Promise.resolve()),
  };
  const session = new VoiceSession({
    createRoom: rooms.create,
    media,
    settings,
    capture,
    appSound: new FakeAppSound(),
  });
  return { rooms, media, settings, session, capture, server: fakeServer() };
}

async function joined() {
  const parts = setup();
  await parts.session.join(parts.server, 7);
  await tick();
  return parts;
}

describe('joining and leaving', () => {
  it('joins with a token from the server, on its origin, and opens the microphone', async () => {
    const { rooms, session, server } = await joined();
    expect(server.voiceToken).toHaveBeenCalledWith(7);
    expect(rooms.last.connect).toHaveBeenCalledWith('https://amigos.example.com', 'lk-token');
    expect(rooms.last.devices).toEqual({ microphone: 'default', speaker: 'default' });
    expect(session.getView()).toMatchObject({ phase: 'connected', channel: { channelId: 7 } });
    expect(server.setVoice).toHaveBeenLastCalledWith({ selfMute: false, selfDeaf: false });
    expect(rooms.last.microphoneOpen).toBe(true);
    expect(session.isIn('https://amigos.example.com', 7)).toBe(true);
  });

  it('does nothing when asked to join the channel it is in, and leaves it for another', async () => {
    const { rooms, session, server } = await joined();
    await session.join(server, 7);
    expect(rooms.made).toHaveLength(1);
    const other = fakeServer('https://vizinhos.example.com');
    await session.join(other, 2);
    expect(rooms.made[0]?.disconnect).toHaveBeenCalled();
    expect(server.setVoice).toHaveBeenLastCalledWith(undefined);
    expect(session.getView().channel).toEqual({ origin: other.server.origin, channelId: 2 });
  });

  it('leaves: disconnects, stops reporting, and keeps the switches', async () => {
    const { rooms, session, server } = await joined();
    session.setMute(true);
    await session.leave();
    expect(rooms.last.disconnect).toHaveBeenCalled();
    expect(server.setVoice).toHaveBeenLastCalledWith(undefined);
    expect(session.getView()).toMatchObject({ phase: 'idle', channel: undefined, selfMute: true });
    expect(await session.stats()).toBeUndefined();
  });

  it('connects to the LiveKit URL the server gives', async () => {
    const { rooms, session, server } = setup();
    await session.join({ ...server, mediaUrl: 'wss://lk.example.com/' }, 7);
    expect(rooms.last.connect).toHaveBeenCalledWith('wss://lk.example.com/', 'lk-token');
  });

  it('a server without voice refuses, and stops offering it', async () => {
    const { session, server, rooms } = setup();
    server.answer({ ok: false, reason: 'feature_disabled' });
    await session.join(server, 7);
    expect(server.voiceWithdrawn).toHaveBeenCalled();
    expect(server.setVoice).toHaveBeenLastCalledWith(undefined);
    expect(session.isIn(server.server.origin)).toBe(false);
    expect(rooms.made).toHaveLength(0);
    expect(session.getView()).toMatchObject({
      phase: 'idle',
      problem: { refused: { reason: 'feature_disabled' } },
    });
    session.dismiss();
    expect(session.getView().problem).toBeUndefined();
  });

  it('reports other refusals without withdrawing voice', async () => {
    const { session, server } = setup();
    server.answer({ ok: false, reason: 'not_found' });
    await session.join(server, 7);
    expect(server.voiceWithdrawn).not.toHaveBeenCalled();
    expect(session.getView().problem).toEqual({ refused: { reason: 'not_found' } });
  });

  it('says when the media server cannot be reached', async () => {
    const { session, server, rooms } = setup();
    rooms.prepare = (room) => {
      room.connectResult = Promise.reject(new Error('could not establish signal connection'));
    };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await session.join(server, 7);
    expect(session.getView()).toMatchObject({ phase: 'idle', problem: 'media_unreachable' });
    expect(server.setVoice.mock.calls).toEqual([[undefined]]);
    expect(rooms.last.disconnect).toHaveBeenCalled();
    expect(await session.stats()).toBeUndefined();
  });

  it('drops a join overtaken by a leave', async () => {
    const { session, server, rooms } = setup();
    const joining = session.join(server, 7);
    await session.leave();
    await joining;
    expect(rooms.made).toHaveLength(0);
    expect(session.getView().phase).toBe('idle');
  });

  it('makes no room for a join left while the devices are listed', async () => {
    const { session, server, rooms, media } = setup();
    const listing = deferred<[]>();
    media.list.mockReturnValueOnce(listing.promise);
    const joining = session.join(server, 7);
    await vi.waitFor(() => expect(media.list).toHaveBeenCalled());
    await session.leave();
    listing.resolve([]);
    await joining;
    expect(rooms.made).toHaveLength(0);
    expect(session.getView().phase).toBe('idle');
  });

  it('disconnects a room left while it connects, and never reports it joined', async () => {
    const { session, server, rooms } = setup();
    const connecting = deferred();
    rooms.prepare = (room) => {
      room.connectResult = connecting.promise;
    };
    const joining = session.join(server, 7);
    await vi.waitFor(() => expect(rooms.made).toHaveLength(1));
    await session.leave();
    expect(rooms.last.disconnect).toHaveBeenCalled();
    connecting.resolve();
    await joining;
    expect(session.getView()).toMatchObject({ phase: 'idle', channel: undefined });
    expect(server.setVoice.mock.calls.every(([switches]) => switches === undefined)).toBe(true);
    expect(rooms.last.setMicrophone).not.toHaveBeenCalled();
    expect(await session.stats()).toBeUndefined();
  });
});

describe('switches', () => {
  it('mutes, deafens (which mutes too) and restores, telling the server and the room', async () => {
    const { rooms, session, server } = await joined();
    session.setMute(true);
    await tick();
    expect(server.setVoice).toHaveBeenLastCalledWith({ selfMute: true, selfDeaf: false });
    expect(rooms.last.microphoneOpen).toBe(false);
    session.setMute(false);
    session.setDeaf(true);
    await tick();
    expect(server.setVoice).toHaveBeenLastCalledWith({ selfMute: true, selfDeaf: true });
    expect(rooms.last.setDeafened).toHaveBeenLastCalledWith(true);
    expect(rooms.last.microphoneOpen).toBe(false);
    session.setMute(false);
    await tick();
    expect(session.getView()).toMatchObject({ selfMute: false, selfDeaf: false });
    expect(rooms.last.microphoneOpen).toBe(true);
  });

  it('opens the microphone only while the push-to-talk key is held', async () => {
    const { rooms, session, settings } = await joined();
    settings.set({ voice: { ...DEFAULT_SETTINGS.voice, inputMode: 'pushToTalk' } });
    await tick();
    expect(rooms.last.microphoneOpen).toBe(false);
    session.talk(true);
    session.talk(true);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(true);
    expect(session.getView().talking).toBe(true);
    session.talk(false);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(false);
  });

  it('mutes the member when the microphone cannot be opened', async () => {
    const { session, server, rooms } = setup();
    rooms.prepare = (room) => {
      room.microphoneResult = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
    };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await session.join(server, 7);
    await tick();
    await tick();
    expect(session.getView()).toMatchObject({
      phase: 'connected',
      selfMute: true,
      problem: 'microphone',
    });
    expect(server.setVoice).toHaveBeenLastCalledWith({ selfMute: true, selfDeaf: false });
  });
});

describe('listening only', () => {
  it('keeps the microphone closed, without a problem, when the token cannot publish it', async () => {
    const { session, server, rooms } = setup();
    server.answer({ ok: true, value: { token: 'lk-token', sources: [] } });
    await session.join(server, 7);
    await tick();
    expect(session.getView()).toMatchObject({
      phase: 'connected',
      listenOnly: true,
      selfMute: false,
      problem: undefined,
    });
    expect(rooms.last.microphoneOpen).toBe(false);
    expect(server.setVoice).toHaveBeenLastCalledWith({ selfMute: true, selfDeaf: false });
    await session.leave();
    expect(session.getView().listenOnly).toBe(false);
  });
});

describe('what LiveKit reports', () => {
  it('shows who speaks by member id, the quality, and reconnecting', async () => {
    const { rooms, session } = await joined();
    rooms.last.events.speakers(['7', '12', 'agent-x', '9007199254740993']);
    rooms.last.events.quality('good');
    rooms.last.events.state('reconnecting');
    expect(session.getView()).toMatchObject({
      speaking: new Set([7, 12]),
      quality: 'good',
      phase: 'reconnecting',
    });
    rooms.last.events.state('connected');
    expect(session.getView().phase).toBe('connected');
  });

  it('ends with the reason LiveKit gives, and ignores an older room', async () => {
    const { rooms, session, server } = await joined();
    const first = rooms.last;
    first.events.state('disconnected', 'removed');
    expect(session.getView()).toMatchObject({ phase: 'idle', problem: 'removed' });
    expect(server.setVoice).toHaveBeenLastCalledWith(undefined);
    expect(await session.stats()).toBeUndefined();
    await session.join(server, 8);
    first.events.speakers(['1']);
    first.events.state('disconnected', 'lost');
    expect(session.getView()).toMatchObject({ phase: 'connected', speaking: new Set() });
  });
});

describe('volumes and devices', () => {
  it('plays each person at their volume, and back at 100% when it is reset', async () => {
    const volumes = { [volumeKey(FINGERPRINT, 12)]: 150, [volumeKey('pc1-other', 3)]: 20 };
    const parts = setup();
    parts.settings.set({ voice: { ...DEFAULT_SETTINGS.voice, volumes } });
    await parts.session.join(parts.server, 7);
    expect(parts.rooms.last.setVolume.mock.calls).toEqual([['12', 1.5]]);
    parts.settings.set({ voice: DEFAULT_SETTINGS.voice });
    expect(parts.rooms.last.setVolume).toHaveBeenLastCalledWith('12', 1);
  });

  it('uses the chosen microphone, and the system default once it is unplugged', async () => {
    const { rooms, media, settings, session, server } = setup();
    const headset = { kind: 'microphone' as const, deviceId: 'h1', label: 'Headset' };
    media.devices = [headset];
    settings.set({
      devices: { ...DEFAULT_SETTINGS.devices, microphone: { id: 'h1', label: 'Headset' } },
    });
    await session.join(server, 7);
    expect(rooms.last.devices.microphone).toBe('h1');
    media.plug([]);
    await tick();
    expect(rooms.last.switchDevice).toHaveBeenCalledWith('microphone', 'default');
    const speakers = { kind: 'speaker' as const, deviceId: 's2', label: 'Desk speakers' };
    media.devices = [speakers];
    settings.set({
      devices: { ...DEFAULT_SETTINGS.devices, speaker: { id: 's2', label: 'Desk speakers' } },
    });
    await tick();
    expect(rooms.last.switchDevice).toHaveBeenLastCalledWith('speaker', 's2');
  });

  it('measures while connected', async () => {
    const { rooms, session } = await joined();
    rooms.last.statsResult = { roundTrip: 40 };
    expect(await session.stats()).toEqual({ roundTrip: 40 });
  });
});
