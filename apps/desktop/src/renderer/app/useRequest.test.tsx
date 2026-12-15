import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Result } from '../../shared/servers';
import { usePending, useRequest, useRunning } from './useRequest';

/** A promise the test settles itself. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('a request', () => {
  it('is pending until its answer, which goes to whoever sent it', async () => {
    const answer = deferred<Result<number>>();
    const done = vi.fn();
    const { result } = renderHook(() => useRequest());
    expect(result.current).toMatchObject({ pending: false, failure: undefined });
    act(() => result.current.run(() => answer.promise, done));
    expect(result.current.pending).toBe(true);
    await act(async () => answer.resolve({ ok: true, value: 7 }));
    expect(result.current).toMatchObject({ pending: false, failure: undefined });
    expect(done).toHaveBeenCalledExactlyOnceWith(7);
  });

  it('keeps why it was refused, until the next one or until told to forget', async () => {
    const done = vi.fn();
    const failed = vi.fn();
    const refuse = () => Promise.resolve<Result<number>>({ ok: false, reason: 'forbidden' });
    const { result } = renderHook(() => useRequest());
    await act(async () => result.current.run(refuse, done, failed));
    expect(result.current).toMatchObject({ pending: false, failure: { reason: 'forbidden' } });
    expect(result.current.failure).not.toHaveProperty('ok');
    expect(failed).toHaveBeenCalledExactlyOnceWith({ reason: 'forbidden' });
    expect(done).not.toHaveBeenCalled();
    act(() => result.current.reset());
    expect(result.current.failure).toBeUndefined();
    await act(async () => result.current.run(refuse, done));
    const answer = deferred<Result<number>>();
    act(() => result.current.run(() => answer.promise, done));
    expect(result.current).toMatchObject({ pending: true, failure: undefined });
    await act(async () => answer.resolve({ ok: true, value: 1 }));
  });

  it('reads a call that rejects as an unexpected failure', async () => {
    const failed = vi.fn();
    const { result } = renderHook(() => useRequest());
    await act(async () =>
      result.current.run(() => Promise.reject(new Error('gone')), vi.fn(), failed),
    );
    expect(result.current).toMatchObject({ pending: false, failure: { reason: 'unexpected' } });
    expect(failed).toHaveBeenCalledExactlyOnceWith({ reason: 'unexpected' });
  });

  it('does not refuse a second one: the first answer ends the wait', async () => {
    const [first, second] = [deferred<Result<string>>(), deferred<Result<string>>()];
    const done = vi.fn();
    const { result } = renderHook(() => useRequest());
    act(() => result.current.run(() => first.promise, done));
    act(() => result.current.run(() => second.promise, done));
    await act(async () => first.resolve({ ok: true, value: 'first' }));
    expect(result.current.pending).toBe(false);
    await act(async () => second.resolve({ ok: false, reason: 'unreachable' }));
    expect(result.current.failure).toEqual({ reason: 'unreachable' });
    expect(done).toHaveBeenCalledExactlyOnceWith('first');
  });

  it('still tells whoever sent it once its component has gone', async () => {
    const [kept, refused] = [deferred<Result<number>>(), deferred<Result<number>>()];
    const done = vi.fn();
    const failed = vi.fn();
    const { result, unmount } = renderHook(() => useRequest());
    act(() => result.current.run(() => kept.promise, done));
    act(() => result.current.run(() => refused.promise, done, failed));
    const before = result.current;
    unmount();
    await act(async () => {
      kept.resolve({ ok: true, value: 3 });
      refused.resolve({ ok: false, reason: 'unreachable' });
    });
    expect(done).toHaveBeenCalledExactlyOnceWith(3);
    expect(failed).toHaveBeenCalledExactlyOnceWith({ reason: 'unreachable' });
    expect(result.current).toBe(before);
  });
});

describe('work that says itself what its answer means', () => {
  it('is pending until it settles, either way', async () => {
    const [kept, broken] = [deferred<string>(), deferred<string>()];
    const done = vi.fn();
    const failed = vi.fn();
    const { result } = renderHook(() => usePending());
    expect(result.current.pending).toBe(false);
    act(() => result.current.run(() => kept.promise, done, failed));
    expect(result.current.pending).toBe(true);
    await act(async () => kept.resolve('started'));
    expect(result.current.pending).toBe(false);
    expect(done).toHaveBeenCalledExactlyOnceWith('started');
    const error = new Error('gone');
    act(() => result.current.run(() => broken.promise, done, failed));
    await act(async () => broken.reject(error));
    expect(result.current.pending).toBe(false);
    expect(failed).toHaveBeenCalledExactlyOnceWith(error);
  });

  it('says which of several is running', async () => {
    const renaming = deferred<void>();
    const { result } = renderHook(() => useRunning<string>());
    expect(result.current.running).toBeUndefined();
    let settled: Promise<void> = Promise.resolve();
    act(() => {
      settled = result.current.run('laptop', () => renaming.promise, vi.fn());
    });
    expect(result.current.running).toBe('laptop');
    await act(async () => {
      renaming.resolve();
      await settled;
    });
    expect(result.current.running).toBeUndefined();
  });

  it('passes on a rejection nobody asked to hear, the wait over', async () => {
    const error = new Error('gone');
    const { result } = renderHook(() => useRunning<string>());
    let settled: Promise<void> = Promise.resolve();
    await act(async () => {
      settled = result.current.run('laptop', () => Promise.reject(error), vi.fn());
      await settled.catch(() => undefined);
    });
    await expect(settled).rejects.toBe(error);
    expect(result.current.running).toBeUndefined();
  });

  it('still tells how it went once its component has gone', async () => {
    const work = deferred<string>();
    const done = vi.fn();
    const { result, unmount } = renderHook(() => usePending());
    act(() => result.current.run(() => work.promise, done));
    const before = result.current;
    unmount();
    await act(async () => work.resolve('late'));
    expect(done).toHaveBeenCalledExactlyOnceWith('late');
    expect(result.current).toBe(before);
  });
});
