import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppAudioChunk, AppAudioStatus } from '../../shared/app-audio';
import { fakeHelperPorts, helperFrames } from '../test-support/capture-helper';
import { APP_CHOICE_TTL_MS, AppAudioService, type AppAudioServicePorts } from './service';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A channel to the window, which the test can close from the window's side. */
function fakeChannel() {
  const closers: (() => void)[] = [];
  const channel = {
    post: vi.fn<(chunk: AppAudioChunk) => void>(),
    onClose: (listener: () => void) => closers.push(listener),
    close: vi.fn(),
    closeFromWindow: () => {
      for (const closer of closers) {
        closer();
      }
    },
  };
  return channel;
}

function setup(unavailable: ReturnType<AppAudioServicePorts['unavailable']> = undefined) {
  const helpers = fakeHelperPorts();
  const channels: ReturnType<typeof fakeChannel>[] = [];
  const ports = {
    unavailable: () => unavailable,
    helper: vi.fn<AppAudioServicePorts['helper']>(() => helpers),
    channel: () => {
      const channel = fakeChannel();
      channels.push(channel);
      return channel;
    },
    status: vi.fn<(status: AppAudioStatus) => void>(),
    now: () => Date.now(),
    log: () => undefined,
  };
  return { service: new AppAudioService(ports), ports, helpers, channels };
}

const CHOICE = { window: '656170', name: 'Hades II' };

describe('AppAudioService', () => {
  it('opens nothing the picker did not choose', () => {
    const { service, ports } = setup();
    expect(service.open()).toEqual({ ok: false, reason: 'notChosen' });
    expect(ports.helper).not.toHaveBeenCalled();
  });

  it('opens the window chosen once, and its sound reaches the window', () => {
    const { service, ports, helpers, channels } = setup();
    service.arm(CHOICE);
    expect(service.open()).toEqual({ ok: true });
    expect(ports.helper).toHaveBeenCalledExactlyOnceWith('656170');
    helpers.spawned[0]?.send(helperFrames.hello(), helperFrames.audio(0, 4));
    expect(ports.status).toHaveBeenCalledWith({ state: 'running' });
    expect(channels[0]?.post).toHaveBeenCalledWith(
      expect.objectContaining({ position: 0, flags: 1 }),
    );
    expect(service.open()).toEqual({ ok: false, reason: 'notChosen' });
  });

  it('forgets a choice that was disarmed or not opened in time', () => {
    const { service } = setup();
    service.arm(CHOICE);
    service.disarm();
    expect(service.open()).toEqual({ ok: false, reason: 'notChosen' });
    service.arm(CHOICE);
    vi.advanceTimersByTime(APP_CHOICE_TTL_MS + 1);
    expect(service.open()).toEqual({ ok: false, reason: 'notChosen' });
  });

  it('says why when the helper cannot run here', () => {
    for (const [unavailable, reason] of [
      ['missing', 'missing'],
      ['oldWindows', 'unsupported'],
      ['unsupported', 'unsupported'],
    ] as const) {
      const { service, ports } = setup(unavailable);
      service.arm(CHOICE);
      expect(service.open()).toEqual({ ok: false, reason });
      expect(ports.helper).not.toHaveBeenCalled();
    }
  });

  it('stops the sound when closed, when the window closes its port, or when a new one opens', () => {
    const { service, helpers, channels } = setup();
    service.arm(CHOICE);
    service.open();
    service.close();
    expect(helpers.spawned[0]?.inputClosed).toBe(true);
    expect(channels[0]?.close).toHaveBeenCalled();
    service.arm(CHOICE);
    service.open();
    channels[1]?.closeFromWindow();
    expect(helpers.spawned[1]?.inputClosed).toBe(true);
    service.arm(CHOICE);
    service.open();
    service.arm(CHOICE);
    service.open();
    expect(helpers.spawned[2]?.inputClosed).toBe(true);
    expect(helpers.spawned[3]?.inputClosed).toBe(false);
  });

  it('tells the window when the sound fails, and closes its port', () => {
    const { service, ports, helpers, channels } = setup();
    service.arm(CHOICE);
    service.open();
    helpers.spawned[0]?.send(helperFrames.failure(5));
    helpers.spawned[0]?.exit();
    expect(ports.status).toHaveBeenCalledWith({ state: 'failed', reason: 'accessDenied' });
    expect(channels[0]?.close).toHaveBeenCalled();
  });
});
