// The microphone guests hear (voice.md §8): it MUST NOT be open in the watch room while
// it is closed in voice, in any order of events, including voice failing to open it. The
// watch room's microphone is a mirror of voice's, opened and closed by the same decision,
// and opened only once voice's is open (microphone-control.ts).

import { fc, test } from '@fast-check/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { InputMode } from '../../../shared/settings';
import { tick } from '../../test-support/voice-session';
import { sharing, withLiveLink } from '../../test-support/watch-link';
import type { FakeWatchRoom } from '../../test-support/watch-room';

afterEach(() => {
  vi.restoreAllMocks();
});

type Voice = Awaited<ReturnType<typeof sharing>>;

/** What voice's microphone and the guests' are now, once every change is made. */
async function microphones(voice: Voice, watch: FakeWatchRoom) {
  await tick();
  return { voice: voice.room.microphoneOpen, guests: watch.microphone };
}

describe('the microphone guests hear', () => {
  it('stays closed when the member muted before creating the link', async () => {
    const voice = await sharing();
    voice.session.setMute(true);
    await voice.session.watchLink.create();
    const watch = voice.watchRooms.last;
    expect(await microphones(voice, watch)).toEqual({ voice: false, guests: 'none' });
    voice.session.setMute(false);
    expect(await microphones(voice, watch)).toEqual({ voice: true, guests: 'open' });
  });

  it('closes when the member mutes or deafens after creating it', async () => {
    const { session, room, watch, ...voice } = await withLiveLink();
    expect(await microphones({ ...voice, session, room }, watch)).toEqual({
      voice: true,
      guests: 'open',
    });
    session.setMute(true);
    expect(await microphones({ ...voice, session, room }, watch)).toEqual({
      voice: false,
      guests: 'closed',
    });
    session.setMute(false);
    session.setDeaf(true);
    expect(await microphones({ ...voice, session, room }, watch)).toEqual({
      voice: false,
      guests: 'closed',
    });
  });

  it('follows push-to-talk, closing with voice after the key is let go or lost', async () => {
    const voice = await withLiveLink();
    voice.setVoice({ inputMode: 'pushToTalk', releaseDelay: 200 });
    expect(await microphones(voice, voice.watch)).toEqual({ voice: false, guests: 'closed' });
    voice.session.talk(true);
    expect(await microphones(voice, voice.watch)).toEqual({ voice: true, guests: 'open' });
    voice.session.keyLost();
    expect(await microphones(voice, voice.watch)).toEqual({ voice: true, guests: 'open' });
    voice.clock.advance(200);
    expect(await microphones(voice, voice.watch)).toEqual({ voice: false, guests: 'closed' });
  });

  it('follows push-to-mute, held and latched when the key is lost while held', async () => {
    const voice = await withLiveLink();
    voice.setVoice({ inputMode: 'pushToMute' });
    voice.session.talk(true);
    expect(await microphones(voice, voice.watch)).toEqual({ voice: false, guests: 'closed' });
    voice.session.keyLost();
    expect(voice.session.getView().keyMuting).toBe('latched');
    expect(await microphones(voice, voice.watch)).toEqual({ voice: false, guests: 'closed' });
    voice.session.talk(false);
    expect(await microphones(voice, voice.watch)).toEqual({ voice: true, guests: 'open' });
  });

  it('closes in both when voice cannot open it, which mutes the member', async () => {
    const voice = await withLiveLink();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    voice.session.setMute(true);
    await tick();
    voice.room.microphoneResult = () => Promise.reject(new Error('gone'));
    voice.session.setMute(false);
    expect(await microphones(voice, voice.watch)).toEqual({ voice: false, guests: 'closed' });
    expect(voice.session.getView().selfMute).toBe(true);
  });

  it('is asked to open for guests only once it opened in voice', async () => {
    const voice = await withLiveLink();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    voice.session.setMute(true);
    await tick();
    let opening: (() => void) | undefined;
    voice.room.microphoneResult = () => new Promise<void>((resolve) => (opening = resolve));
    voice.watch.setMicrophone.mockClear();
    voice.session.setMute(false);
    await tick();
    expect(voice.watch.setMicrophone).not.toHaveBeenCalled();
    opening?.();
    expect(await microphones(voice, voice.watch)).toEqual({ voice: true, guests: 'open' });
  });

  it('is never asked to open for guests when voice cannot open it', async () => {
    const voice = await withLiveLink();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    voice.session.setMute(true);
    await tick();
    voice.room.microphoneResult = () => Promise.reject(new Error('gone'));
    voice.watch.setMicrophone.mockClear();
    voice.session.setMute(false);
    expect(await microphones(voice, voice.watch)).toEqual({ voice: false, guests: 'closed' });
    expect(voice.watch.setMicrophone).not.toHaveBeenCalledWith(true);
  });

  it('leaves voice as it is when only the watch room cannot open it', async () => {
    const voice = await sharing();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    voice.watchRooms.prepare = (room) => {
      room.microphoneResult = () => Promise.reject(new Error('busy'));
    };
    await voice.session.watchLink.create();
    expect(await microphones(voice, voice.watchRooms.last)).toEqual({
      voice: true,
      guests: 'none',
    });
    expect(voice.session.getView().selfMute).toBe(false);
  });

  it('switches device with voice, and a closed microphone stays closed', async () => {
    const voice = await withLiveLink();
    voice.session.setMute(true);
    await tick();
    expect(voice.watch.device).toBe('default');
    const headset = { kind: 'microphone' as const, deviceId: 'headset', label: 'Headset' };
    voice.media.plug([headset]);
    voice.setDevices({ microphone: { id: 'headset', label: 'Headset' } });
    expect(await microphones(voice, voice.watch)).toEqual({ voice: false, guests: 'closed' });
    expect(voice.room.switchDevice).toHaveBeenCalledWith('microphone', 'headset');
    expect(voice.watch.device).toBe('headset');
  });

  it('opens a new link’s room with the microphone voice uses', async () => {
    const voice = await sharing();
    voice.media.plug([{ kind: 'microphone', deviceId: 'headset', label: 'Headset' }]);
    voice.setDevices({ microphone: { id: 'headset', label: 'Headset' } });
    await tick();
    await voice.session.watchLink.create();
    expect(voice.watchRooms.last.device).toBe('headset');
  });

  it('is untouched by a reconnect of either room', async () => {
    const voice = await withLiveLink();
    await tick();
    const calls = voice.watch.setMicrophone.mock.calls.length;
    voice.watch.events.state('reconnecting');
    voice.watch.events.state('connected');
    voice.room.events.state('reconnecting');
    expect(await microphones(voice, voice.watch)).toEqual({ voice: true, guests: 'open' });
    voice.room.events.state('connected');
    expect(voice.watch.setMicrophone.mock.calls.length).toBe(calls);
  });

  it('is not published at all with the switch off, and taken down when turned off', async () => {
    const voice = await sharing();
    voice.session.watchLink.choose({ microphone: false });
    await voice.session.watchLink.create();
    const watch = voice.watchRooms.last;
    expect(await microphones(voice, watch)).toEqual({ voice: true, guests: 'none' });
    expect(watch.setMicrophone).not.toHaveBeenCalled();
    voice.session.watchLink.choose({ microphone: true });
    expect(await microphones(voice, watch)).toEqual({ voice: true, guests: 'open' });
    voice.session.watchLink.choose({ microphone: false });
    expect(await microphones(voice, watch)).toEqual({ voice: true, guests: 'none' });
    expect(watch.dropMicrophone).toHaveBeenCalled();
  });

  it('is not published by a member who may only listen', async () => {
    const voice = await withLiveLink({ sources: ['screenShare', 'screenShareAudio'] });
    expect(voice.session.getView().listenOnly).toBe(true);
    await tick();
    expect(voice.watch.setMicrophone).not.toHaveBeenCalled();
  });

  test.prop([fc.array(fc.constantFrom(...STEPS), { maxLength: 25 })])(
    'is never open for guests while closed in voice, in any order of events',
    async (steps) => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const voice = await sharing();
      // Whether voice's microphone was open each time guests' was asked to open.
      const askedWhileVoiceOpen: boolean[] = [];
      voice.watchRooms.prepare = (room) => {
        room.microphoneResult = () => {
          askedWhileVoiceOpen.push(voice.room.microphoneLive);
          return Promise.resolve();
        };
      };
      for (const step of steps) {
        await play(voice, step);
        await tick();
        for (const watch of voice.watchRooms.made) {
          if (watch.microphone === 'open') {
            expect(watch.disconnected).toBe(false);
            expect(voice.room.microphoneLive).toBe(true);
          }
        }
      }
      expect(askedWhileVoiceOpen).not.toContain(false);
    },
  );
});

/** What can happen, in any order: the member, the key, the settings, the link, LiveKit. */
const STEPS = [
  'mute',
  'unmute',
  'deafen',
  'undeafen',
  'keyDown',
  'keyUp',
  'keyLost',
  'wait',
  'voiceActivity',
  'pushToTalk',
  'pushToMute',
  'create',
  'stop',
  'microphoneOn',
  'microphoneOff',
  'reconnectVoice',
  'reconnectWatch',
  'microphoneBreaks',
  'microphoneWorks',
] as const;

type Step = (typeof STEPS)[number];

const MODES: Partial<Record<Step, InputMode>> = {
  voiceActivity: 'voiceActivity',
  pushToTalk: 'pushToTalk',
  pushToMute: 'pushToMute',
};

async function play(voice: Voice, step: Step): Promise<void> {
  const { session } = voice;
  const mode = MODES[step];
  if (mode) {
    voice.setVoice({ inputMode: mode });
    return;
  }
  const actions: Partial<Record<Step, () => unknown>> = {
    mute: () => session.setMute(true),
    unmute: () => session.setMute(false),
    deafen: () => session.setDeaf(true),
    undeafen: () => session.setDeaf(false),
    keyDown: () => session.talk(true),
    keyUp: () => session.talk(false),
    keyLost: () => session.keyLost(),
    wait: () => voice.clock.advance(250),
    create: () => session.watchLink.create(),
    stop: () => session.watchLink.stop(),
    microphoneOn: () => session.watchLink.choose({ microphone: true }),
    microphoneOff: () => session.watchLink.choose({ microphone: false }),
    reconnectVoice: () => {
      voice.room.events.state('reconnecting');
      voice.room.events.state('connected');
    },
    reconnectWatch: () => voice.watchRooms.made.at(-1)?.events.state('reconnecting'),
    microphoneBreaks: () => {
      voice.room.microphoneResult = () => Promise.reject(new Error('gone'));
    },
    microphoneWorks: () => {
      voice.room.microphoneResult = () => Promise.resolve();
    },
  };
  await actions[step]?.();
}
