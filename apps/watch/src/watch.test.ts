import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { grant } from './test-support/fakes';
import { CODE, settle, setup, show, watching } from './test-support/watch';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('opening the link', () => {
  it('waits for the guest to press Watch when the link has a code', () => {
    const { watch, rendered, api } = setup();
    expect(watch.state).toEqual({ kind: 'ready' });
    expect(rendered).toEqual([{ kind: 'ready' }]);
    expect(api.requests).toEqual([]);
  });

  it('says the link is incomplete without a code, and offers nothing to press', async () => {
    const { watch, api } = setup(null);
    expect(watch.state).toEqual({ kind: 'invalid' });
    watch.start();
    watch.retry();
    await settle();
    expect(api.requests).toEqual([]);
    expect(watch.state).toEqual({ kind: 'invalid' });
  });
});

describe('pressing Watch', () => {
  it('sends the code alone, unlocking sound in the same gesture', async () => {
    const { watch, api, targets } = setup();
    watch.start();
    expect(targets).toHaveBeenCalledTimes(1);
    expect(watch.state).toEqual({ kind: 'connecting' });
    await settle();
    expect(api.requests.map(({ code }) => code)).toEqual([CODE]);
  });

  it('does not ask twice while connecting', async () => {
    const { watch, api } = setup();
    watch.start();
    watch.start();
    await settle();
    expect(api.requests).toHaveLength(1);
  });
});

describe('when there is no token', () => {
  it.each([
    ['unknown', { kind: 'unknown' }],
    ['full', { kind: 'full' }],
    ['disabled', { kind: 'disabled' }],
    ['limited', { kind: 'limited' }],
    ['unreachable', { kind: 'unreachable' }],
  ] as const)('a %s answer shows %j', async (failure, state) => {
    const { watch, api } = setup();
    watch.start();
    await settle();
    api.fail(failure);
    await settle();
    expect(watch.state).toEqual(state);
  });

  it.each(['full', 'limited', 'unreachable'] as const)(
    'a %s stream can be tried again, from a new gesture',
    async (failure) => {
      const { watch, api, targets } = setup();
      watch.start();
      await settle();
      api.fail(failure);
      await settle();
      watch.retry();
      expect(targets).toHaveBeenCalledTimes(2);
      expect(watch.state).toEqual({ kind: 'connecting' });
      await settle();
      expect(api.requests).toHaveLength(2);
    },
  );

  it.each(['unknown', 'disabled'] as const)('an %s link cannot be tried again', async (failure) => {
    const { watch, api } = setup();
    watch.start();
    await settle();
    api.fail(failure);
    await settle();
    watch.retry();
    await settle();
    expect(api.requests).toHaveLength(1);
  });
});

describe('joining the room', () => {
  it('connects with the grant at the current volume', async () => {
    const { watch, api, stream } = setup();
    watch.setVolume(0.4);
    watch.start();
    await settle();
    const value = api.grant(grant({ url: 'wss://media.example.com' }));
    await settle();
    const { options } = stream.latest();
    expect(options).toMatchObject({
      url: 'wss://media.example.com',
      token: value.token,
      volume: 0.4,
    });
  });

  it('waits for the picture once in the room', async () => {
    const { watch, grant: value } = await watching();
    expect(watch.state).toEqual({
      kind: 'waiting',
      show: show(value),
      soundBlocked: false,
      watching: undefined,
    });
  });

  it('shows the picture when it arrives, says when it goes, and shows it again', async () => {
    const { watch, session, grant: value } = await watching();
    session.emit({ type: 'picture', present: true });
    expect(watch.state).toEqual({
      kind: 'watching',
      show: show(value),
      soundBlocked: false,
      watching: undefined,
    });
    session.emit({ type: 'picture', present: false });
    expect(watch.state).toEqual({
      kind: 'paused',
      show: show(value),
      soundBlocked: false,
      watching: undefined,
    });
    session.emit({ type: 'picture', present: true });
    expect(watch.state.kind).toBe('watching');
  });

  it('waits rather than pauses before any picture came', async () => {
    const { watch, session } = await watching();
    session.emit({ type: 'picture', present: false });
    expect(watch.state.kind).toBe('waiting');
  });

  it('watches at once when the picture arrived while connecting', async () => {
    const { watch, api, stream } = setup();
    watch.start();
    await settle();
    api.grant();
    await settle();
    stream.latest().options.onEvent({ type: 'picture', present: true });
    stream.latest().options.onEvent({ type: 'sound', blocked: true });
    expect(watch.state).toEqual({ kind: 'connecting' });
    stream.latest().join();
    await settle();
    expect(watch.state).toMatchObject({ kind: 'watching', soundBlocked: true });
  });

  it('cannot reach a room that refuses the connection', async () => {
    const { watch, api, stream } = setup();
    watch.start();
    await settle();
    api.grant();
    await settle();
    stream.latest().fail();
    await settle();
    expect(watch.state).toEqual({ kind: 'unreachable' });
  });

  it('cannot reach the room when LiveKit’s code does not load', async () => {
    const page = setup(CODE, () => Promise.reject(new Error('chunk failed')));
    page.watch.start();
    await settle();
    page.api.grant();
    await settle();
    expect(page.watch.state).toEqual({ kind: 'unreachable' });
  });
});

describe('sound', () => {
  it('says when the browser holds it back, until it plays', async () => {
    const { watch, session } = await watching();
    session.emit({ type: 'sound', blocked: true });
    expect(watch.state).toMatchObject({ kind: 'waiting', soundBlocked: true });
    await watch.startSound();
    expect(session.startSound).toHaveBeenCalledTimes(1);
    session.emit({ type: 'sound', blocked: false });
    expect(watch.state).toMatchObject({
      kind: 'waiting',
      soundBlocked: false,
      watching: undefined,
    });
  });

  it('has nothing to start before the room is joined', async () => {
    const { watch } = setup();
    await expect(watch.startSound()).resolves.toBeUndefined();
  });

  it('follows one volume, from 0 to 1, and mute', async () => {
    const { watch, session } = await watching();
    expect(session.setVolume).toHaveBeenLastCalledWith(1);
    watch.setVolume(0.25);
    expect(session.setVolume).toHaveBeenLastCalledWith(0.25);
    watch.setMuted(true);
    expect(session.setVolume).toHaveBeenLastCalledWith(0);
    watch.setVolume(2);
    expect(session.setVolume).toHaveBeenLastCalledWith(0);
    watch.setMuted(false);
    expect(session.setVolume).toHaveBeenLastCalledWith(1);
    watch.setVolume(-1);
    expect(session.setVolume).toHaveBeenLastCalledWith(0);
  });
});

describe('how many watch', () => {
  it('shows the count the room gives, once in the room', async () => {
    const { watch, session, grant: value } = await watching();
    session.emit({ type: 'watching', count: 3 });
    expect(watch.state).toEqual({
      kind: 'waiting',
      show: show(value),
      soundBlocked: false,
      watching: 3,
    });
    session.emit({ type: 'picture', present: true });
    session.emit({ type: 'watching', count: 2 });
    expect(watch.state).toMatchObject({ kind: 'watching', watching: 2 });
  });

  it('counts the guest even before the server has', async () => {
    const { watch, session } = await watching();
    session.emit({ type: 'watching', count: 0 });
    expect(watch.state).toMatchObject({ watching: 1 });
  });

  it('keeps the count given while connecting, and forgets it on a fresh start', async () => {
    const { watch, api, stream } = setup();
    watch.start();
    await settle();
    api.grant();
    await settle();
    stream.latest().options.onEvent({ type: 'watching', count: 4 });
    stream.latest().join();
    await settle();
    expect(watch.state).toMatchObject({ watching: 4 });
    stream.latest().session.emit({ type: 'lost' });
    await vi.advanceTimersByTimeAsync(1_000);
    api.fail('full');
    await settle();
    watch.retry();
    await settle();
    api.grant();
    await settle();
    stream.latest().join();
    await settle();
    expect(watch.state).toMatchObject({ kind: 'waiting', watching: undefined });
  });
});
