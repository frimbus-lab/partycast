// What the page does when the connection drops, the stream ends, or the guest leaves.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { settle, setup, show, watching } from './test-support/watch';
import { RESTORE_DELAYS } from './watch';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});
describe('a dropped connection that LiveKit restores', () => {
  it('says it is reconnecting, then returns to what it showed', async () => {
    const { watch, session } = await watching();
    session.emit({ type: 'picture', present: true });
    session.emit({ type: 'reconnecting' });
    expect(watch.state.kind).toBe('reconnecting');
    session.emit({ type: 'picture', present: true });
    expect(watch.state.kind).toBe('reconnecting');
    session.emit({ type: 'reconnected' });
    expect(watch.state.kind).toBe('watching');
  });

  it('is not reported before the room is joined', async () => {
    const { watch, api, stream } = setup();
    watch.submit('Ana');
    await settle();
    api.grant();
    await settle();
    stream.latest().options.onEvent({ type: 'reconnecting' });
    stream.latest().options.onEvent({ type: 'reconnected' });
    stream.latest().options.onEvent({ type: 'lost' });
    expect(watch.state).toEqual({ kind: 'connecting' });
  });
});

describe('the end of the stream', () => {
  it('says the stream ended, naming who shared', async () => {
    const { watch, session, grant: value } = await watching();
    session.emit({ type: 'ended' });
    expect(watch.state).toEqual({ kind: 'ended', show: show(value) });
    expect(session.disconnect).toHaveBeenCalledTimes(1);
    watch.retry();
    await settle();
    expect(watch.state.kind).toBe('ended');
  });

  it('says the stream ended when it ends while connecting', async () => {
    const { watch, api, stream } = setup();
    watch.submit('Ana');
    await settle();
    api.grant();
    await settle();
    stream.latest().options.onEvent({ type: 'ended' });
    const late = stream.latest().join();
    await settle();
    expect(watch.state).toEqual({ kind: 'ended' });
    expect(late.disconnect).toHaveBeenCalledTimes(1);
  });
});

describe('a connection LiveKit could not restore', () => {
  async function lost() {
    const page = await watching();
    page.session.emit({ type: 'lost' });
    return page;
  }

  it('reconnects with a new token after a moment', async () => {
    const { watch, api, stream, session, targets } = await lost();
    expect(watch.state.kind).toBe('reconnecting');
    expect(session.disconnect).toHaveBeenCalledTimes(1);
    expect(api.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(RESTORE_DELAYS[0] ?? 0);
    expect(api.requests).toHaveLength(2);
    expect(api.latest().name).toBe('Ana');
    api.grant();
    await settle();
    stream.latest().join();
    await settle();
    expect(watch.state.kind).toBe('waiting');
    expect(targets).toHaveBeenCalledTimes(1);
  });

  it('ignores the old room once it reconnects', async () => {
    const { watch, api, stream, session } = await lost();
    await vi.advanceTimersByTimeAsync(RESTORE_DELAYS[0] ?? 0);
    api.grant();
    await settle();
    stream.latest().join();
    await settle();
    session.emit({ type: 'ended' });
    expect(watch.state.kind).toBe('waiting');
  });

  it.each(['unknown', 'disabled', 'refused'] as const)(
    'ends the stream when the link answers %s',
    async (failure) => {
      const { watch, api, grant: value } = await lost();
      await vi.advanceTimersByTimeAsync(RESTORE_DELAYS[0] ?? 0);
      api.fail(failure);
      await settle();
      expect(watch.state).toEqual({ kind: 'ended', show: show(value) });
    },
  );

  it('says the stream is full when another guest took the place', async () => {
    const { watch, api } = await lost();
    await vi.advanceTimersByTimeAsync(RESTORE_DELAYS[0] ?? 0);
    api.fail('full');
    await settle();
    expect(watch.state).toEqual({ kind: 'full' });
  });

  it('keeps trying, waiting longer each time, then says it was lost', async () => {
    const { watch, api, stream, grant: value } = await lost();
    for (const [at, delay] of RESTORE_DELAYS.entries()) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(api.requests).toHaveLength(at + 1);
      await vi.advanceTimersByTimeAsync(1);
      if (at % 2 === 0) {
        api.fail(at === 0 ? 'limited' : 'unreachable');
      } else {
        api.grant();
        await settle();
        stream.latest().fail();
      }
      await settle();
      expect(watch.state.kind).toBe(at === RESTORE_DELAYS.length - 1 ? 'lost' : 'reconnecting');
    }
    expect(watch.state).toEqual({ kind: 'lost', show: show(value) });
  });

  it('can be tried again once lost', async () => {
    const { watch, api } = await lost();
    for (const delay of RESTORE_DELAYS) {
      await vi.advanceTimersByTimeAsync(delay);
      api.fail('unreachable');
      await settle();
    }
    watch.retry();
    expect(watch.state).toEqual({ kind: 'connecting' });
  });

  it('stops trying when the guest leaves', async () => {
    const { watch, api } = await lost();
    watch.leave();
    await vi.advanceTimersByTimeAsync(RESTORE_DELAYS.reduce((sum, delay) => sum + delay, 0));
    expect(api.requests).toHaveLength(1);
  });

  it('drops an answer that comes after the guest left', async () => {
    const { watch, api, stream } = await lost();
    await vi.advanceTimersByTimeAsync(RESTORE_DELAYS[0] ?? 0);
    watch.leave();
    api.grant();
    await settle();
    expect(stream.attempts).toHaveLength(1);
    expect(watch.state.kind).toBe('reconnecting');
  });
});

describe('leaving the page', () => {
  it('leaves the room', async () => {
    const { watch, session } = await watching();
    watch.leave();
    expect(session.disconnect).toHaveBeenCalledTimes(1);
  });

  it('drops a token that arrives after leaving', async () => {
    const { watch, api, stream } = setup();
    watch.submit('Ana');
    await settle();
    watch.leave();
    api.grant();
    await settle();
    expect(stream.attempts).toEqual([]);
    expect(watch.state).toEqual({ kind: 'connecting' });
  });

  it('leaves a room joined after leaving', async () => {
    const { watch, api, stream } = setup();
    watch.submit('Ana');
    await settle();
    api.grant();
    await settle();
    watch.leave();
    stream.latest().session.disconnect.mockRejectedValueOnce(new Error('already gone'));
    const late = stream.latest().join();
    await settle();
    expect(late.disconnect).toHaveBeenCalledTimes(1);
  });

  it('ignores a connection that fails after leaving', async () => {
    const { watch, api, stream } = setup();
    watch.submit('Ana');
    await settle();
    api.grant();
    await settle();
    watch.leave();
    stream.latest().fail();
    await settle();
    expect(watch.state).toEqual({ kind: 'connecting' });
  });

  it('survives a room that fails to say goodbye', async () => {
    const { watch, session } = await watching();
    session.disconnect.mockRejectedValueOnce(new Error('already gone'));
    watch.leave();
    await settle();
    expect(session.disconnect).toHaveBeenCalledTimes(1);
  });
});
