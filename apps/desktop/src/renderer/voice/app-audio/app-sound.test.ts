import { describe, expect, it, vi } from 'vitest';

import type { AppAudioStatus } from '../../../shared/app-audio';
import { AppSound, type AppSoundDeps, PORT_TIMEOUT_MS } from './app-sound';
import { isAppAudioChunk } from './chunks';
import type { AppAudioTrack } from './track';

const TRACK = { kind: 'audio' } as MediaStreamTrack;

function setup(overrides: Partial<AppSoundDeps> = {}) {
  const port = new MessageChannel().port1;
  const played: AppAudioTrack = { track: TRACK, stop: vi.fn() };
  const bridge = {
    open: vi.fn<AppSoundDeps['bridge']['open']>(() => Promise.resolve({ ok: true })),
    close: vi.fn<AppSoundDeps['bridge']['close']>(() => Promise.resolve()),
    onStatus: vi.fn<AppSoundDeps['bridge']['onStatus']>(() => () => undefined),
  };
  const nextPort = vi.fn<AppSoundDeps['nextPort']>(() => Promise.resolve(port));
  const track = vi.fn<AppSoundDeps['track']>(() => Promise.resolve(played));
  const sound = new AppSound({ bridge, nextPort, track, ...overrides });
  return { sound, deps: { nextPort, track }, bridge, played, port };
}

describe('AppSound', () => {
  it('listens for the port before asking, then plays it into a track', async () => {
    const { sound, deps, bridge, port } = setup();
    expect(await sound.start()).toEqual({ ok: true, track: TRACK });
    expect(deps.nextPort.mock.invocationCallOrder[0]).toBeLessThan(
      bridge.open.mock.invocationCallOrder[0] ?? 0,
    );
    expect(deps.nextPort).toHaveBeenCalledWith(PORT_TIMEOUT_MS, expect.any(AbortSignal));
    expect(deps.track).toHaveBeenCalledWith(port);
  });

  it('stops waiting for a port when the main process says no', async () => {
    const { sound, deps, bridge } = setup();
    bridge.open.mockResolvedValueOnce({ ok: false, reason: 'missing' });
    expect(await sound.start()).toEqual({ ok: false, reason: 'missing' });
    expect(deps.nextPort.mock.calls[0]?.[1].aborted).toBe(true);
    expect(deps.track).not.toHaveBeenCalled();
  });

  it('counts a failed bridge, a port that never came, or Web Audio refusing as a crash', async () => {
    const refused = setup();
    refused.bridge.open.mockRejectedValueOnce(new Error('gone'));
    expect(await refused.sound.start()).toEqual({ ok: false, reason: 'crashed' });
    const late = setup({ nextPort: () => Promise.reject(new Error('timed out')) });
    expect(await late.sound.start()).toEqual({ ok: false, reason: 'crashed' });
    expect(late.bridge.close).toHaveBeenCalled();
    const silent = setup({ track: () => Promise.reject(new Error('no worklet')) });
    expect(await silent.sound.start()).toEqual({ ok: false, reason: 'crashed' });
  });

  it('stops the track and the capture, and passes the main process’s statuses on', async () => {
    const { sound, bridge, played } = setup();
    await sound.start();
    sound.stop();
    expect(played.stop).toHaveBeenCalledOnce();
    expect(bridge.close).toHaveBeenCalled();
    const listener = (_status: AppAudioStatus) => undefined;
    sound.onStatus(listener);
    expect(bridge.onStatus).toHaveBeenCalledWith(listener);
  });

  it('logs a failure to close', async () => {
    const { sound, bridge } = setup();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    bridge.close.mockRejectedValueOnce(new Error('gone'));
    sound.stop();
    await vi.waitFor(() => expect(logged).toHaveBeenCalled());
  });
});

describe('isAppAudioChunk', () => {
  it('accepts whole stereo frames at a position, and nothing else', () => {
    expect(isAppAudioChunk({ position: 0, flags: 1, pcm: new Uint8Array(8) })).toBe(true);
    for (const chunk of [
      null,
      'chunk',
      { position: -1, flags: 0, pcm: new Uint8Array(4) },
      { position: 0.5, flags: 0, pcm: new Uint8Array(4) },
      { position: 0, flags: 0.5, pcm: new Uint8Array(4) },
      { position: 0, flags: 0, pcm: new Uint8Array(6) },
      { position: 0, flags: 0, pcm: new Uint8Array(64 * 1024 + 4) },
      { position: 0, flags: 0, pcm: [0, 0, 0, 0] },
    ]) {
      expect(isAppAudioChunk(chunk)).toBe(false);
    }
  });
});
