// The push-to-talk key's release delay and push-to-mute, through the voice session, on a
// clock that moves only when a test moves it.

import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { MAX_RELEASE_DELAY, RELEASE_DELAY_STEP } from '../../shared/settings';
import { inVoice, tick } from '../test-support/voice-session';
import { microphoneOpen } from './voice-view';

/** In voice in push-to-talk with a release delay of `releaseDelay`, the key held. */
async function talking(releaseDelay = 200) {
  const parts = await inVoice();
  parts.setVoice({ inputMode: 'pushToTalk', releaseDelay });
  parts.session.talk(true);
  await tick();
  expect(parts.rooms.last.microphoneOpen).toBe(true);
  return parts;
}

describe('the push-to-talk release delay', () => {
  it('keeps the microphone open for the delay after the key goes up, then closes it', async () => {
    const { session, rooms, clock } = await talking(300);
    session.talk(false);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(true);
    expect(session.getView().talking).toBe(true);
    expect(clock.pending()).toEqual([300]);
    clock.advance(299);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(true);
    clock.advance(1);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(false);
    expect(session.getView().talking).toBe(false);
    expect(clock.pending()).toEqual([]);
  });

  it('closes at once with a delay of 0', async () => {
    const { session, rooms, clock } = await talking(0);
    session.talk(false);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(false);
    expect(clock.pending()).toEqual([]);
  });

  it('stays open when the key goes down again within the delay', async () => {
    const { session, rooms, clock } = await talking();
    session.talk(false);
    clock.advance(150);
    session.talk(true);
    expect(clock.pending()).toEqual([]);
    clock.advance(MAX_RELEASE_DELAY);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(true);
    session.talk(false);
    session.talk(false);
    expect(clock.pending()).toEqual([200]);
  });

  it('lets the key go through the delay when the window loses focus', async () => {
    const { session, rooms, clock } = await talking();
    session.keyLost();
    expect(clock.pending()).toEqual([200]);
    clock.advance(200);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(false);
  });

  it('waits for nothing when the key goes up without having gone down', async () => {
    const { session, clock, setVoice } = await inVoice();
    setVoice({ inputMode: 'pushToTalk' });
    session.talk(false);
    expect(clock.pending()).toEqual([]);
  });

  it('closes at once, leaving no timer, when the member leaves within the delay', async () => {
    const { session, rooms, clock } = await talking();
    const room = rooms.last;
    session.talk(false);
    await session.leave();
    expect(clock.pending()).toEqual([]);
    expect(session.getView().talking).toBe(false);
    expect(room.disconnect).toHaveBeenCalled();
  });

  it('keeps nothing open out of voice', async () => {
    const { session, clock, setVoice } = await inVoice();
    setVoice({ inputMode: 'pushToTalk' });
    await session.leave();
    session.talk(true);
    session.talk(false);
    expect(clock.pending()).toEqual([]);
    expect(session.getView().talking).toBe(false);
  });

  it.each([
    ['mutes', (session: Parts['session']) => session.setMute(true)],
    ['deafens', (session: Parts['session']) => session.setDeaf(true)],
  ])('closes at once, leaving no timer, when the member %s within the delay', async (_, act) => {
    const { session, rooms, clock } = await talking();
    session.talk(false);
    act(session);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(false);
    expect(clock.pending()).toEqual([]);
    session.setMute(false);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(false);
  });

  it('lets a mute win over the key held, and opens again when unmuted while held', async () => {
    const { session, rooms } = await talking();
    session.setMute(true);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(false);
    session.setMute(false);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(true);
  });

  it('lets the key go at once, leaving no timer, when the mode changes within the delay', async () => {
    const { session, rooms, clock, setVoice } = await talking();
    session.talk(false);
    setVoice({ inputMode: 'voiceActivity' });
    await tick();
    expect(clock.pending()).toEqual([]);
    expect(session.getView().talking).toBe(false);
    expect(rooms.last.microphoneOpen).toBe(true);
    setVoice({ inputMode: 'pushToTalk' });
    await tick();
    expect(rooms.last.microphoneOpen).toBe(false);
  });

  test.prop([delay, fc.array(step, { maxLength: 30 })])(
    'is open exactly while the key is held, or let go less than the delay ago, unmuted',
    async (releaseDelay, steps) => {
      const { session, clock, setVoice } = await inVoice();
      setVoice({ inputMode: 'pushToTalk', releaseDelay });
      const model = new KeyModel(releaseDelay);
      for (const next of steps) {
        model.take(next);
        play(session, clock, next);
        expect(microphoneOpen(session.getView(), 'pushToTalk')).toBe(model.open());
        expect(clock.pending().length).toBe(model.closesAt === undefined ? 0 : 1);
      }
      await session.leave();
      expect(clock.pending()).toEqual([]);
    },
  );
});

type Parts = Awaited<ReturnType<typeof inVoice>>;

type Step =
  | { readonly kind: 'down' }
  | { readonly kind: 'up' }
  /** The window lost focus. */
  | { readonly kind: 'lost' }
  | { readonly kind: 'wait'; readonly ms: number }
  | { readonly kind: 'mute'; readonly on: boolean };

const step: fc.Arbitrary<Step> = fc.oneof(
  fc.constantFrom<Step>({ kind: 'down' }, { kind: 'up' }, { kind: 'lost' }),
  fc.integer({ min: 0, max: MAX_RELEASE_DELAY + 500 }).map((ms): Step => ({ kind: 'wait', ms })),
  fc.boolean().map((on): Step => ({ kind: 'mute', on })),
);

const delay = fc
  .integer({ min: 0, max: MAX_RELEASE_DELAY / RELEASE_DELAY_STEP })
  .map((n) => n * RELEASE_DELAY_STEP);

/**
 * What push-to-talk should do, written plainly: the key, when it closes, and mute. Losing
 * focus lets the key go, as letting it go does.
 */
class KeyModel {
  held = false;
  closesAt: number | undefined;
  muted = false;
  private now = 0;

  constructor(private readonly delay: number) {}

  take(next: Step): void {
    if (next.kind === 'down') {
      this.held = true;
      this.closesAt = undefined;
    } else if ((next.kind === 'up' || next.kind === 'lost') && this.held) {
      this.held = false;
      this.closesAt = this.delay > 0 ? this.now + this.delay : undefined;
    } else if (next.kind === 'wait') {
      this.now += next.ms;
      this.closesAt =
        this.closesAt !== undefined && this.now >= this.closesAt ? undefined : this.closesAt;
    } else if (next.kind === 'mute') {
      this.muted = next.on;
      this.closesAt = next.on ? undefined : this.closesAt;
    }
  }

  open(): boolean {
    return !this.muted && (this.held || this.closesAt !== undefined);
  }
}

function play(session: Parts['session'], clock: Parts['clock'], next: Step): void {
  if (next.kind === 'wait') {
    clock.advance(next.ms);
  } else if (next.kind === 'mute') {
    session.setMute(next.on);
  } else if (next.kind === 'lost') {
    session.keyLost();
  } else {
    session.talk(next.kind === 'down');
  }
}

describe('push to mute', () => {
  async function pushToMute() {
    const parts = await inVoice();
    parts.setVoice({ inputMode: 'pushToMute', releaseDelay: 500 });
    await tick();
    expect(parts.rooms.last.microphoneOpen).toBe(true);
    return parts;
  }

  it('closes the microphone while the key is held, and opens it at once when let go', async () => {
    const { session, rooms, clock } = await pushToMute();
    session.talk(true);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(false);
    expect(session.getView()).toMatchObject({
      keyMuting: 'held',
      talking: false,
      selfMute: false,
    });
    session.talk(false);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(true);
    expect(clock.pending()).toEqual([]);
  });

  it('stays muted when the window loses focus with the key held, until the key goes up', async () => {
    const { session, rooms } = await pushToMute();
    session.talk(true);
    session.keyLost();
    await tick();
    expect(session.getView().keyMuting).toBe('latched');
    expect(rooms.last.microphoneOpen).toBe(false);
    session.keyLost();
    expect(session.getView().keyMuting).toBe('latched');
    session.talk(false);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(true);
  });

  it('opens again after a press and release once focus is back', async () => {
    const { session, rooms } = await pushToMute();
    session.talk(true);
    session.keyLost();
    session.talk(true);
    await tick();
    expect(session.getView().keyMuting).toBe('held');
    expect(rooms.last.microphoneOpen).toBe(false);
    session.talk(false);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(true);
  });

  it('clears a latched mute when the mode changes', async () => {
    const { session, rooms, setVoice } = await pushToMute();
    session.talk(true);
    session.keyLost();
    setVoice({ inputMode: 'voiceActivity' });
    await tick();
    expect(session.getView().keyMuting).toBe(false);
    expect(rooms.last.microphoneOpen).toBe(true);
  });

  it('changes nothing when the window loses focus with the key not held', async () => {
    const { session, rooms } = await pushToMute();
    session.keyLost();
    await tick();
    expect(session.getView().keyMuting).toBe(false);
    expect(rooms.last.microphoneOpen).toBe(true);
  });

  test.prop([fc.array(step, { maxLength: 30 })])(
    'is closed while the key is held, and from losing focus with it held until it goes up',
    async (steps) => {
      const { session, clock, setVoice } = await inVoice();
      setVoice({ inputMode: 'pushToMute' });
      let keyMuted = false;
      let muted = false;
      for (const next of steps) {
        if (next.kind === 'down' || next.kind === 'up') {
          keyMuted = next.kind === 'down';
        } else if (next.kind === 'mute') {
          muted = next.on;
        }
        play(session, clock, next);
        expect(microphoneOpen(session.getView(), 'pushToMute')).toBe(!muted && !keyMuted);
        expect(clock.pending()).toEqual([]);
      }
    },
  );

  it('keeps a mute when the key goes up', async () => {
    const { session, rooms } = await pushToMute();
    session.setMute(true);
    session.talk(true);
    session.talk(false);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(false);
  });

  it('keeps the key held through leaving and joining again', async () => {
    const { session, rooms, join } = await pushToMute();
    session.talk(true);
    await session.leave();
    await join();
    await tick();
    expect(rooms.last.microphoneOpen).toBe(false);
    session.talk(false);
    await tick();
    expect(rooms.last.microphoneOpen).toBe(true);
  });

  it('lets the key go when the mode changes while it is held', async () => {
    const { session, rooms, setVoice } = await pushToMute();
    session.talk(true);
    setVoice({ inputMode: 'voiceActivity' });
    await tick();
    expect(session.getView().keyMuting).toBe(false);
    expect(rooms.last.microphoneOpen).toBe(true);
  });

  it('ignores the key in voice activity', async () => {
    const { session, rooms, setVoice } = await pushToMute();
    setVoice({ inputMode: 'voiceActivity' });
    session.talk(true);
    await tick();
    expect(session.getView()).toMatchObject({ keyMuting: false, talking: false });
    expect(rooms.last.microphoneOpen).toBe(true);
  });
});
