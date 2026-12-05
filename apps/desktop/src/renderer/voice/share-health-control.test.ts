import { describe, expect, it, vi } from 'vitest';

import { inVoice, tick } from '../test-support/voice-session';
import { APPEAR_SAMPLES, CLEAR_SAMPLES } from './share-health';
import { HEALTH_INTERVAL_MS } from './share-health-control';

const SOFTWARE = [{ type: 'outbound-rtp', kind: 'video', powerEfficientEncoder: false }];
const HARDWARE = [{ type: 'outbound-rtp', kind: 'video', powerEfficientEncoder: true }];

/** A session sharing, whose share reports `report` until a test changes it. */
async function sharing(report: Iterable<unknown> = SOFTWARE) {
  const parts = await inVoice();
  parts.room.shareReport = () => Promise.resolve(report);
  await parts.session.share();
  /** Lets `samples` readings of the share's statistics come in. */
  const read = async (samples: number) => {
    for (let index = 0; index < samples; index += 1) {
      parts.clock.advance(HEALTH_INTERVAL_MS);
      await tick();
    }
  };
  return { ...parts, read, health: () => parts.session.getView().share.health };
}

describe('the health of a live share', () => {
  it('reads the share’s statistics on a slow poll, and says what strains it once it holds', async () => {
    const { room, read, health, clock } = await sharing();
    expect(clock.pending()).toEqual([HEALTH_INTERVAL_MS]);
    await read(APPEAR_SAMPLES - 1);
    expect(health()).toBeUndefined();
    await read(1);
    expect(health()).toBe('software');
    expect(room.shareStats).toHaveBeenCalledTimes(APPEAR_SAMPLES);
    room.shareReport = () => Promise.resolve(HARDWARE);
    await read(CLEAR_SAMPLES - 1);
    expect(health()).toBe('software');
    await read(1);
    expect(health()).toBeUndefined();
  });

  it('stops reading and takes the note down when the share stops, or voice ends', async () => {
    const { session, room, read, health, clock } = await sharing();
    await read(APPEAR_SAMPLES);
    expect(health()).toBe('software');
    await session.stopSharing();
    expect(health()).toBeUndefined();
    expect(clock.pending()).toEqual([]);
    await session.share();
    expect(health()).toBeUndefined();
    await session.leave();
    expect(clock.pending()).toEqual([]);
    expect(room.shareStats).toHaveBeenCalledTimes(APPEAR_SAMPLES);
  });

  it('drops a reading that comes back after the share stopped', async () => {
    const { session, room, read, health, clock } = await sharing();
    let answer: (report: Iterable<unknown>) => void = () => undefined;
    room.shareReport = () => new Promise((resolve) => (answer = resolve));
    await read(1);
    await session.stopSharing();
    answer(SOFTWARE);
    await tick();
    expect(health()).toBeUndefined();
    expect(clock.pending()).toEqual([]);
  });

  it('keeps one poll through LiveKit saying again that the share is live', async () => {
    const { room, clock } = await sharing();
    room.events.sharing(true);
    expect(clock.pending()).toEqual([HEALTH_INTERVAL_MS]);
  });

  it('goes on after a reading fails, saying so once a share, and counts nothing for it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { room, read, health } = await sharing();
    room.shareReport = () => Promise.reject(new Error('closed'));
    await read(3);
    expect(error).toHaveBeenCalledTimes(1);
    room.shareReport = () => Promise.resolve(SOFTWARE);
    await read(APPEAR_SAMPLES - 1);
    expect(health()).toBeUndefined();
    await read(1);
    expect(health()).toBe('software');
  });

  it('counts nothing while the room has no share to report', async () => {
    const { room, read, health } = await sharing();
    room.shareReport = () => Promise.resolve(undefined);
    await read(APPEAR_SAMPLES * 2);
    expect(health()).toBeUndefined();
  });
});
