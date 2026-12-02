// How the app reports a share to the picker that started it (ADR 0036): live once
// published, a failure with the reason it can name, and the person's next choice
// shared; the voice panel says why only when the picker could not.

import { describe, expect, it, vi } from 'vitest';

import type { PickResult } from '../../shared/capture';
import { inVoice, tick } from '../test-support/voice-session';
import { SHARE_PRESETS } from './shares';

const SCREEN: PickResult = { ok: true, audio: 'none', quality: 'standard' };
const AGAIN: PickResult = { ok: true, audio: 'none', quality: 'highest' };

/** A session whose first share fails as `error` does; console errors are expected. */
async function failingWith(error: unknown) {
  const parts = await inVoice();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  parts.room.shareResult = () => Promise.reject(error);
  parts.capture.pick.mockResolvedValueOnce(SCREEN);
  return parts;
}

/** A share past Go live whose publishing the test finishes. */
async function publishing() {
  const parts = await inVoice();
  let publish: () => void = () => undefined;
  parts.room.shareResult = () => new Promise((resolve) => (publish = resolve));
  parts.capture.pick.mockResolvedValueOnce(SCREEN);
  const sharing = parts.session.share();
  await vi.waitFor(() => expect(parts.room.setScreenShare).toHaveBeenCalled());
  return { ...parts, sharing, publish: () => publish() };
}

describe('reporting a share to its picker', () => {
  it('reports it live once published, before starting the sound', async () => {
    const { session, capture, appSound } = await inVoice();
    const order: string[] = [];
    capture.settled.mockImplementation((result) => {
      order.push(result.ok ? 'live' : 'failed');
      return Promise.resolve(null);
    });
    const started = appSound.result;
    appSound.result = () => {
      order.push('sound');
      return started();
    };
    capture.pick.mockResolvedValueOnce({ ...SCREEN, audio: 'app', app: 'Hades II' });
    await session.share();
    expect(capture.settled).toHaveBeenCalledExactlyOnceWith({ ok: true });
    expect(order).toEqual(['live', 'sound']);
    expect(session.getView().problem).toBeUndefined();
  });

  it('leaves a failure the picker shows out of the voice panel, and shares the next choice', async () => {
    const { session, capture, room } = await failingWith(new DOMException('', 'NotFoundError'));
    capture.settled.mockResolvedValueOnce(AGAIN);
    room.shareResult = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new DOMException('', 'NotFoundError'))
      .mockResolvedValueOnce(undefined);
    await session.share();
    expect(capture.settled.mock.calls).toEqual([
      [{ ok: false, reason: 'sourceGone' }],
      [{ ok: true }],
    ]);
    expect(room.setScreenShare).toHaveBeenLastCalledWith({
      audio: false,
      preset: SHARE_PRESETS.highest,
    });
    expect(session.getView()).toMatchObject({ share: { state: 'on', quality: 'highest' } });
    expect(session.getView().problem).toBeUndefined();
  });

  it('stops quietly when the person closes the picker after a failure', async () => {
    const { session, capture } = await failingWith(new Error('negotiation failed'));
    capture.settled.mockResolvedValueOnce({ ok: false, reason: 'cancelled' });
    await session.share();
    expect(capture.settled).toHaveBeenCalledWith({ ok: false, reason: 'publish' });
    expect(session.getView()).toMatchObject({ share: { state: 'off' }, problem: undefined });
  });

  it('says there is nothing to share when choosing again finds nothing', async () => {
    const { session, capture } = await failingWith(new Error('negotiation failed'));
    capture.settled.mockResolvedValueOnce({ ok: false, reason: 'unavailable' });
    await session.share();
    expect(session.getView()).toMatchObject({ problem: 'nothingToShare' });
  });

  it('shows the failure in the voice panel when the picker is gone, or cannot be told', async () => {
    const closed = await failingWith(new DOMException('', 'NotAllowedError'));
    await closed.session.share();
    expect(closed.session.getView()).toMatchObject({
      share: { state: 'off' },
      problem: { share: 'denied' },
    });
    const broken = await failingWith(new DOMException('', 'NotAllowedError'));
    broken.capture.settled.mockRejectedValueOnce(new Error('no bridge'));
    await broken.session.share();
    expect(broken.session.getView().problem).toEqual({ share: 'denied' });
  });

  it('names each failure it can tell apart', async () => {
    const cases: [unknown, string][] = [
      [new DOMException('', 'NotAllowedError'), 'denied'],
      [new DOMException('', 'SecurityError'), 'denied'],
      [new DOMException('', 'NotFoundError'), 'sourceGone'],
      [new DOMException('', 'NotReadableError'), 'sourceGone'],
      [new DOMException('', 'AbortError'), 'sourceGone'],
      [new DOMException('', 'OperationError'), 'publish'],
      [new Error('publication of local track timed out'), 'publish'],
      ['not even an error', 'publish'],
    ];
    for (const [error, reason] of cases) {
      const { session, capture } = await failingWith(error);
      await session.share();
      expect(capture.settled).toHaveBeenCalledExactlyOnceWith({ ok: false, reason });
    }
  });

  it('reports the four-share cap, before publishing or when the server revokes the share', async () => {
    const full = await inVoice();
    full.room.events.shares(['2', '3', '4', '5']);
    await full.session.share();
    expect(full.room.setScreenShare).not.toHaveBeenCalled();
    expect(full.capture.settled).toHaveBeenCalledWith({ ok: false, reason: 'full' });
    const revoked = await failingWith(new Error('insufficient permissions'));
    revoked.room.shareResult = () => {
      revoked.room.events.sources(['microphone']);
      return Promise.reject(new Error('insufficient permissions'));
    };
    await revoked.session.share();
    expect(revoked.capture.settled).toHaveBeenCalledWith({ ok: false, reason: 'full' });
  });
});

describe('a share starting as voice and the picker change', () => {
  it('tells the picker when the voice connection drops while it starts', async () => {
    const { session, capture, room, sharing, publish } = await publishing();
    room.events.state('disconnected', 'lost');
    expect(capture.settled).toHaveBeenCalledExactlyOnceWith({
      ok: false,
      reason: 'disconnected',
    });
    expect(capture.cancel).not.toHaveBeenCalled();
    publish();
    await sharing;
    expect(session.getView()).toMatchObject({ phase: 'idle', problem: 'lost' });
  });

  it('closes the picker, without a report, when the person leaves voice while it starts', async () => {
    const { session, capture, sharing, publish } = await publishing();
    await session.leave();
    expect(capture.cancel).toHaveBeenCalled();
    expect(capture.settled).not.toHaveBeenCalled();
    publish();
    await sharing;
  });

  it('closes a picker still choosing when the voice connection drops', async () => {
    const { session, capture, room } = await inVoice();
    capture.pick.mockReturnValueOnce(new Promise(() => undefined));
    void session.share();
    await tick();
    room.events.state('disconnected', 'lost');
    expect(capture.cancel).toHaveBeenCalled();
    expect(capture.settled).not.toHaveBeenCalled();
  });

  it('takes the share down when the person cancels it in the picker while it starts', async () => {
    const { session, capture, room, sharing, publish } = await publishing();
    capture.abandon('cancelled');
    expect(session.getView()).toMatchObject({ share: { state: 'off' }, problem: undefined });
    publish();
    await sharing;
    expect(room.setScreenShare).toHaveBeenLastCalledWith(undefined);
    expect(capture.settled).not.toHaveBeenCalled();
    expect(session.getView().share.state).toBe('off');
  });

  it('takes the share down and says so when the picker gave up waiting', async () => {
    const { session, capture, room, sharing, publish } = await publishing();
    capture.abandon('timeout');
    expect(session.getView()).toMatchObject({
      share: { state: 'off' },
      problem: { share: 'timeout' },
    });
    publish();
    await sharing;
    expect(room.setScreenShare).toHaveBeenLastCalledWith(undefined);
  });

  it('ignores a call-off when no share is starting', async () => {
    const { session, capture, room } = await inVoice();
    capture.abandon('timeout');
    await session.share();
    capture.abandon('cancelled');
    expect(session.getView()).toMatchObject({ share: { state: 'on' }, problem: undefined });
    expect(room.setScreenShare).toHaveBeenCalledTimes(1);
  });
});
