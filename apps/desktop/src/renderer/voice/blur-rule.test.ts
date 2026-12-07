// Background blur fails closed (ADR 0037), as a rule: for any order of blur turned on and
// off, the segmenter getting ready, failing to load or breaking, and the camera turned on
// and off, LiveKit is never sending a raw camera track that is live and enabled while
// blur is on. It runs the voice session, its camera control and the LiveKit camera over
// fakes, checking after every step and at every moment LiveKit is handed media.

import { fc, test } from '@fast-check/vitest';
import type { VoiceToken } from '@partycast/protocol';
import { describe, expect, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '../../shared/settings';
import { Listeners } from '../app/listeners';
import { FakeAppSound } from '../test-support/app-sound';
import { fakeCameraPorts, sendsRaw } from '../test-support/camera';
import { FakeCapture } from '../test-support/capture';
import { FakeMedia } from '../test-support/media';
import { FakeRooms } from '../test-support/voice-room';
import { NO_WATCH_LINKS, noWatchRoom } from '../test-support/watch-room';
import { LiveKitCamera } from './livekit-camera';
import { type VoiceServer, VoiceSession } from './voice-session';

const ACTIONS = [
  'blurOn',
  'blurOff',
  'cameraOn',
  'cameraOff',
  'segmenterReady',
  'segmenterFailed',
  'segmenterBroke',
] as const;
type Action = (typeof ACTIONS)[number];

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const SERVER: VoiceServer = {
  server: { origin: 'https://amigos.example.com', fingerprint: 'pc1-x' },
  mediaUrl: 'https://amigos.example.com',
  voiceToken: () =>
    Promise.resolve({
      ok: true,
      value: { token: 'lk', sources: ['microphone', 'camera'] as VoiceToken['sources'] },
    }),
  setVoice: () => undefined,
  voiceWithdrawn: () => undefined,
  ...NO_WATCH_LINKS,
};

/** The settings, with blur a test turns on and off, as the settings client offers them. */
class BlurSettings {
  private current: Settings = DEFAULT_SETTINGS;
  private readonly listeners = new Listeners();
  readonly get = () => this.current;
  readonly subscribe = this.listeners.add;

  setBlur(cameraBlur: boolean): void {
    this.current = { ...this.current, voice: { ...this.current.voice, cameraBlur } };
    this.listeners.emit();
  }
}

async function inVoice() {
  const settings = new BlurSettings();
  const violations: string[] = [];
  const check = (when: string) => {
    if (settings.get().voice.cameraBlur && sendsRaw(fakes.sent())) {
      violations.push(when);
    }
  };
  const fakes = fakeCameraPorts(() => check('handed to LiveKit'));
  const rooms = new FakeRooms();
  rooms.prepare = (room) => {
    room.setCamera.mockImplementation(new LiveKitCamera(fakes.ports, room.events).port().setCamera);
  };
  const session = new VoiceSession({
    createRoom: rooms.create,
    createWatchRoom: noWatchRoom,
    media: new FakeMedia(),
    settings,
    capture: new FakeCapture(),
    appSound: new FakeAppSound(),
  });
  await session.join(SERVER, 7);
  await tick();
  return { session, settings, fakes, check, violations };
}

type Context = Awaited<ReturnType<typeof inVoice>>;

function act({ session, settings, fakes }: Context, action: Action): void {
  const pending = fakes.blur.pending();
  if (action === 'blurOn' || action === 'blurOff') {
    settings.setBlur(action === 'blurOn');
  } else if (action === 'cameraOn') {
    void session.cameraOn();
  } else if (action === 'cameraOff') {
    void session.cameraOff();
  } else if (action === 'segmenterBroke') {
    fakes.blur.starts.at(-1)?.watch.failed();
  } else if (pending) {
    fakes.blur.settle(pending, action === 'segmenterReady' ? 'ready' : 'fail');
  }
}

describe('background blur fails closed', () => {
  test.prop([fc.array(fc.constantFrom(...ACTIONS), { maxLength: 12 })])(
    'never lets LiveKit send a raw camera while blur is on',
    async (actions) => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const context = await inVoice();
      for (const action of actions) {
        act(context, action);
        context.check(`at once after ${action}`);
        await tick();
        await tick();
        context.check(`after ${action} settled`);
      }
      expect(context.violations).toEqual([]);
    },
  );

  test('sends the blurred camera once the segmenter is ready', async () => {
    const context = await inVoice();
    for (const action of ['blurOn', 'cameraOn', 'segmenterReady'] as const) {
      act(context, action);
      await tick();
      await tick();
    }
    expect(context.fakes.sent()).toEqual([context.fakes.blur.starts[0]?.output]);
    expect(context.session.getView().camera.state).toBe('on');
  });

  test('keeps the camera off, saying why, when the segmenter fails or breaks', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const context = await inVoice();
    for (const action of ['blurOn', 'cameraOn', 'segmenterFailed'] as const) {
      act(context, action);
      await tick();
    }
    expect(context.session.getView()).toMatchObject({
      camera: { state: 'off' },
      problem: 'blurUnavailable',
    });
    for (const action of ['cameraOn', 'segmenterReady', 'segmenterBroke'] as const) {
      act(context, action);
      await tick();
      await tick();
    }
    expect(context.session.getView()).toMatchObject({
      camera: { state: 'off' },
      problem: 'blurFailed',
    });
    expect(context.fakes.sent()).toEqual([]);
  });
});
