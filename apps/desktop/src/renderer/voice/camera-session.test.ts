import type { VoiceToken } from '@partycast/protocol';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '../../shared/settings';
import { Listeners } from '../app/listeners';
import { FakeAppSound } from '../test-support/app-sound';
import { FakeCapture } from '../test-support/capture';
import { FakeMedia } from '../test-support/media';
import { FakeRooms } from '../test-support/voice-room';
import { NO_WATCH_LINKS, noWatchRoom } from '../test-support/watch-room';
import { type VoiceServer, VoiceSession } from './voice-session';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const WEBCAM = { kind: 'camera' as const, deviceId: 'cam1', label: 'Webcam' };
const DESK = { kind: 'camera' as const, deviceId: 'cam2', label: 'Desk camera' };

function server(sources: VoiceToken['sources']): VoiceServer {
  return {
    server: { origin: 'https://amigos.example.com', fingerprint: 'pc1-x' },
    mediaUrl: 'https://amigos.example.com',
    voiceToken: () => Promise.resolve({ ok: true, value: { token: 'lk', sources } }),
    setVoice: vi.fn(),
    voiceWithdrawn: vi.fn(),
    ...NO_WATCH_LINKS,
  };
}

/** Settings a test changes, as the settings client offers them. */
class FakeSettings {
  private current: Settings = DEFAULT_SETTINGS;
  private readonly listeners = new Listeners();
  readonly get = () => this.current;
  readonly subscribe = this.listeners.add;

  setBlur(cameraBlur: boolean): void {
    this.current = { ...this.current, voice: { ...this.current.voice, cameraBlur } };
    this.listeners.emit();
  }

  chooseCamera(device: { deviceId: string; label: string } | null): void {
    const camera = device && { id: device.deviceId, label: device.label };
    this.current = { ...this.current, devices: { ...this.current.devices, camera } };
    this.listeners.emit();
  }
}

async function inVoice(sources: VoiceToken['sources'] = ['microphone', 'camera']) {
  const rooms = new FakeRooms();
  const media = new FakeMedia();
  const settings = new FakeSettings();
  const capture = new FakeCapture();
  const session = new VoiceSession({
    createRoom: rooms.create,
    createWatchRoom: noWatchRoom,
    media,
    settings,
    capture,
    appSound: new FakeAppSound(),
  });
  await session.join(server(sources), 7);
  await tick();
  return { session, rooms, room: rooms.last, media, settings };
}

describe('the camera', () => {
  it('turns on with the system camera, or the chosen one, and off', async () => {
    const { session, room, media, settings } = await inVoice();
    expect(session.getView().camera).toEqual({ allowed: true, state: 'off', blurSlow: false });
    expect(room.setCamera).not.toHaveBeenCalled();
    await session.cameraOn();
    expect(room.camera).toBe('default');
    expect(session.getView().camera.state).toBe('on');
    await session.cameraOff();
    expect(room.setCamera).toHaveBeenLastCalledWith(undefined);
    expect(session.getView().camera.state).toBe('off');
    media.devices = [WEBCAM, DESK];
    settings.chooseCamera(DESK);
    await session.cameraOn();
    expect(room.camera).toBe('cam2');
  });

  it('is not offered without the token’s camera source, and says when it cannot open', async () => {
    const none = await inVoice(['microphone']);
    await none.session.cameraOn();
    expect(none.room.setCamera).not.toHaveBeenCalled();
    const { session, room } = await inVoice();
    room.cameraResult = () => Promise.reject(new DOMException('in use', 'NotReadableError'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await session.cameraOn();
    expect(session.getView()).toMatchObject({ camera: { state: 'off' }, problem: 'camera' });
  });

  it('turns off a camera that finishes opening after it was turned off', async () => {
    const { session, room } = await inVoice();
    let opened: () => void = () => undefined;
    room.cameraResult = () => new Promise((resolve) => (opened = resolve));
    const opening = session.cameraOn();
    await tick();
    expect(session.getView().camera.state).toBe('starting');
    await session.cameraOff();
    opened();
    await opening;
    expect(room.setCamera).toHaveBeenLastCalledWith(undefined);
    expect(session.getView().camera.state).toBe('off');
  });
});

describe('the camera turning off by itself', () => {
  it('when it is unplugged or taken, saying so', async () => {
    const { session, room } = await inVoice();
    await session.cameraOn();
    room.events.cameraLost();
    await tick();
    expect(session.getView()).toMatchObject({ camera: { state: 'off' }, problem: 'cameraGone' });
    expect(room.setCamera).toHaveBeenLastCalledWith(undefined);
  });

  it('when its chosen device disappears, rather than moving to another camera', async () => {
    const { session, room, media, settings } = await inVoice();
    media.devices = [WEBCAM, DESK];
    settings.chooseCamera(WEBCAM);
    await session.cameraOn();
    media.plug([DESK]);
    await tick();
    expect(room.setCamera.mock.calls).toEqual([['cam1', false], [undefined]]);
    expect(session.getView()).toMatchObject({ camera: { state: 'off' }, problem: 'cameraGone' });
  });

  it('moves to the camera the settings choose while it is on', async () => {
    const { session, room, media, settings } = await inVoice();
    media.devices = [WEBCAM, DESK];
    await session.cameraOn();
    settings.chooseCamera(DESK);
    await tick();
    expect(room.camera).toBe('cam2');
    expect(session.getView().camera.state).toBe('on');
  });

  it('when the server takes the camera away, and back', async () => {
    const { session, room } = await inVoice();
    await session.cameraOn();
    room.events.sources(['microphone']);
    await tick();
    expect(session.getView().camera).toEqual({ allowed: false, state: 'off', blurSlow: false });
    expect(room.setCamera).toHaveBeenLastCalledWith(undefined);
    room.events.sources(['microphone', 'camera']);
    expect(session.getView().camera.allowed).toBe(true);
  });

  it('when voice reconnects, until turned on again', async () => {
    const { session, room } = await inVoice();
    await session.cameraOn();
    room.events.state('reconnecting');
    await tick();
    expect(session.getView()).toMatchObject({ camera: { state: 'off' }, problem: 'cameraPaused' });
    expect(room.setCamera).toHaveBeenLastCalledWith(undefined);
  });

  it('when the member leaves voice or moves to another channel', async () => {
    const { session, rooms } = await inVoice();
    await session.cameraOn();
    await session.join(server(['microphone', 'camera']), 8);
    await tick();
    expect(rooms.made[0]?.disconnect).toHaveBeenCalled();
    expect(session.getView().camera).toEqual({ allowed: true, state: 'off', blurSlow: false });
    await session.cameraOn();
    await session.leave();
    expect(session.getView().camera.state).toBe('off');
  });

  it('keeps the camera on when one switch overtakes another', async () => {
    const { session, room, media, settings } = await inVoice();
    const third = { kind: 'camera' as const, deviceId: 'cam3', label: 'Third camera' };
    media.devices = [WEBCAM, DESK, third];
    await session.cameraOn();
    let switched: () => void = () => undefined;
    room.cameraResult = () => new Promise((resolve) => (switched = resolve));
    settings.chooseCamera(DESK);
    await tick();
    room.cameraResult = () => Promise.resolve();
    settings.chooseCamera(third);
    await tick();
    switched();
    await tick();
    expect(room.camera).toBe('cam3');
    expect(session.getView().camera.state).toBe('on');
  });

  it('turns off, releasing the camera, when a switch fails', async () => {
    const { session, room, media, settings } = await inVoice();
    media.devices = [WEBCAM, DESK];
    await session.cameraOn();
    room.cameraResult = () => Promise.reject(new DOMException('in use', 'NotReadableError'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    settings.chooseCamera(DESK);
    await tick();
    expect(room.setCamera).toHaveBeenLastCalledWith(undefined);
    expect(session.getView()).toMatchObject({ camera: { state: 'off' }, problem: 'camera' });
  });

  it('stops a camera still opening when the member is removed from voice', async () => {
    const { session, room } = await inVoice();
    let opened: () => void = () => undefined;
    room.cameraResult = () => new Promise((resolve) => (opened = resolve));
    const opening = session.cameraOn();
    await tick();
    room.events.state('disconnected', 'removed');
    expect(room.setCamera).toHaveBeenLastCalledWith(undefined);
    expect(session.getView()).toMatchObject({ camera: { state: 'off' }, problem: 'removed' });
    opened();
    await opening;
    expect(session.getView().camera.state).toBe('off');
  });

  it('moves to a camera chosen while it was turning on, once it is on', async () => {
    const { session, room, media, settings } = await inVoice();
    media.devices = [WEBCAM, DESK];
    let opened: () => void = () => undefined;
    room.cameraResult = () => new Promise((resolve) => (opened = resolve));
    const opening = session.cameraOn();
    await tick();
    room.cameraResult = () => Promise.resolve();
    settings.chooseCamera(DESK);
    await tick();
    expect(room.setCamera.mock.calls).toEqual([['default', false]]);
    opened();
    await opening;
    await tick();
    expect(room.camera).toBe('cam2');
  });

  it('adds no note when voice reconnects while the member turns the camera off', async () => {
    const { session, room } = await inVoice();
    let opened: () => void = () => undefined;
    room.cameraResult = () => new Promise((resolve) => (opened = resolve));
    const opening = session.cameraOn();
    await tick();
    const off = session.cameraOff();
    room.events.state('reconnecting');
    opened();
    await Promise.all([opening, off]);
    expect(session.getView()).toMatchObject({ camera: { state: 'off' }, problem: undefined });
  });

  it('switches once when the same settings change is reported twice', async () => {
    const { session, room, media, settings } = await inVoice();
    media.devices = [WEBCAM, DESK];
    await session.cameraOn();
    settings.chooseCamera(DESK);
    settings.chooseCamera(DESK);
    await tick();
    expect(room.setCamera.mock.calls).toEqual([
      ['default', false],
      ['cam2', false],
    ]);
  });

  it('says it is turning off until the device is released', async () => {
    const { session, room } = await inVoice();
    let opened: () => void = () => undefined;
    room.cameraResult = () => new Promise((resolve) => (opened = resolve));
    const opening = session.cameraOn();
    await tick();
    const off = session.cameraOff();
    expect(session.getView().camera.state).toBe('stopping');
    opened();
    await Promise.all([opening, off]);
    expect(session.getView().camera.state).toBe('off');
  });

  it('stays on through a resume, which keeps media flowing', async () => {
    const { session, room } = await inVoice();
    await session.cameraOn();
    room.events.state('resuming');
    expect(session.getView()).toMatchObject({ phase: 'reconnecting', camera: { state: 'on' } });
    room.events.state('connected');
    expect(session.getView().phase).toBe('connected');
  });

  it('stays on when the devices cannot be listed', async () => {
    const { session, room, media } = await inVoice();
    await session.cameraOn();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    media.list.mockRejectedValueOnce(new Error('busy'));
    media.plug([]);
    await tick();
    expect(session.getView()).toMatchObject({ camera: { state: 'on' }, problem: undefined });
    expect(room.setCamera.mock.calls).toEqual([['default', false]]);
  });

  it('turns on no camera when voice ends while the devices are listed', async () => {
    const { session, room, media } = await inVoice();
    let listed: (devices: []) => void = () => undefined;
    media.list.mockReturnValueOnce(new Promise((resolve) => (listed = resolve)));
    const opening = session.cameraOn();
    await session.leave();
    listed([]);
    await opening;
    expect(room.setCamera).not.toHaveBeenCalled();
  });

  it('shows the member’s own camera in a preview element', async () => {
    const { session, room } = await inVoice();
    const video = document.createElement('video');
    const stop = session.preview('camera', video);
    expect(room.previews.has(video)).toBe(true);
    stop();
    expect(room.previews.has(video)).toBe(false);
    await session.leave();
    expect(session.preview('camera', video)).toBeTypeOf('function');
  });
});

describe('the camera with background blur (ADR 0037)', () => {
  it('opens blurred when blur is on, and again when blur changes while it is on', async () => {
    const { session, room, settings } = await inVoice();
    settings.setBlur(true);
    expect(room.setCamera).not.toHaveBeenCalled();
    await session.cameraOn();
    settings.setBlur(true);
    settings.setBlur(false);
    await tick();
    expect(room.setCamera.mock.calls).toEqual([
      ['default', true],
      ['default', false],
    ]);
    expect(session.getView().camera.state).toBe('on');
  });

  it('opens again with blur turned on while it is still turning on', async () => {
    const { session, room, settings } = await inVoice();
    let opened: () => void = () => undefined;
    room.cameraResult = () => new Promise((resolve) => (opened = resolve));
    const opening = session.cameraOn();
    await tick();
    room.cameraResult = () => Promise.resolve();
    settings.setBlur(true);
    expect(room.setCamera).toHaveBeenLastCalledWith('default', true);
    opened();
    await opening;
    await tick();
    expect(session.getView().camera.state).toBe('on');
  });

  it('says while blur is slow, and forgets it once the camera opens again or turns off', async () => {
    const { session, room, settings } = await inVoice();
    settings.setBlur(true);
    await session.cameraOn();
    room.events.blurSlow(true);
    expect(session.getView().camera.blurSlow).toBe(true);
    settings.setBlur(false);
    expect(session.getView().camera.blurSlow).toBe(false);
    room.events.blurSlow(true);
    await session.cameraOff();
    expect(session.getView().camera).toMatchObject({ state: 'off', blurSlow: false });
  });

  it('turns off and says so when blur stops working', async () => {
    const { session, room, settings } = await inVoice();
    settings.setBlur(true);
    await session.cameraOn();
    room.events.blurFailed();
    await tick();
    expect(session.getView()).toMatchObject({ camera: { state: 'off' }, problem: 'blurFailed' });
    expect(room.setCamera).toHaveBeenLastCalledWith(undefined);
  });
});
