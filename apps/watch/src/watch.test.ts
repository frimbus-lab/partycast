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
  it('asks for a name when the link has a code', () => {
    const { watch, rendered } = setup();
    expect(watch.state).toEqual({ kind: 'name' });
    expect(rendered).toEqual([{ kind: 'name' }]);
  });

  it('says the link is incomplete without a code, and offers nothing to submit', async () => {
    const { watch, api } = setup(null);
    expect(watch.state).toEqual({ kind: 'invalid' });
    watch.submit('Ana');
    watch.retry();
    await settle();
    expect(api.requests).toEqual([]);
    expect(watch.state).toEqual({ kind: 'invalid' });
  });
});

describe('the name', () => {
  it.each([
    ['', 'empty'],
    ['a'.repeat(33), 'long'],
    ['A\u0000na', 'hidden'],
    ['\u200d', 'blank'],
  ] as const)('%j is not sent and says why', async (input, problem) => {
    const { watch, api, targets } = setup();
    watch.submit(input);
    await settle();
    expect(watch.state).toEqual({ kind: 'name', problem });
    expect(api.requests).toEqual([]);
    expect(targets).not.toHaveBeenCalled();
  });

  it('is sent trimmed with the code, unlocking sound in the same gesture', async () => {
    const { watch, api, targets } = setup();
    watch.submit('  Ana  ');
    expect(targets).toHaveBeenCalledTimes(1);
    expect(watch.state).toEqual({ kind: 'connecting' });
    await settle();
    expect(api.requests.map(({ code, name }) => ({ code, name }))).toEqual([
      { code: CODE, name: 'Ana' },
    ]);
  });

  it('can be corrected after the server refuses it', async () => {
    const { watch, api } = setup();
    watch.submit('Ana');
    await settle();
    api.fail('refused');
    await settle();
    expect(watch.state).toEqual({ kind: 'name', problem: 'refused' });
    watch.submit('Ana Clara');
    await settle();
    expect(api.latest().name).toBe('Ana Clara');
  });

  it('is not sent twice while connecting', async () => {
    const { watch, api } = setup();
    watch.submit('Ana');
    watch.submit('Ana');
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
    watch.submit('Ana');
    await settle();
    api.fail(failure);
    await settle();
    expect(watch.state).toEqual(state);
  });

  it.each(['full', 'limited', 'unreachable'] as const)(
    'a %s stream can be tried again, from a new gesture',
    async (failure) => {
      const { watch, api, targets } = setup();
      watch.submit('Ana');
      await settle();
      api.fail(failure);
      await settle();
      watch.retry();
      expect(targets).toHaveBeenCalledTimes(2);
      expect(watch.state).toEqual({ kind: 'connecting' });
      await settle();
      expect(api.requests).toHaveLength(2);
      expect(api.latest().name).toBe('Ana');
    },
  );

  it.each(['unknown', 'disabled'] as const)('an %s link cannot be tried again', async (failure) => {
    const { watch, api } = setup();
    watch.submit('Ana');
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
    watch.submit('Ana');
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
    expect(watch.state).toEqual({ kind: 'waiting', show: show(value), soundBlocked: false });
  });

  it('shows the picture when it arrives, says when it goes, and shows it again', async () => {
    const { watch, session, grant: value } = await watching();
    session.emit({ type: 'picture', present: true });
    expect(watch.state).toEqual({ kind: 'watching', show: show(value), soundBlocked: false });
    session.emit({ type: 'picture', present: false });
    expect(watch.state).toEqual({ kind: 'paused', show: show(value), soundBlocked: false });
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
    watch.submit('Ana');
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
    watch.submit('Ana');
    await settle();
    api.grant();
    await settle();
    stream.latest().fail();
    await settle();
    expect(watch.state).toEqual({ kind: 'unreachable' });
  });

  it('cannot reach the room when LiveKit’s code does not load', async () => {
    const page = setup(CODE, () => Promise.reject(new Error('chunk failed')));
    page.watch.submit('Ana');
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
    expect(watch.state).toMatchObject({ kind: 'waiting', soundBlocked: false });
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
