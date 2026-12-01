import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import {
  CAPACITY_FRAMES,
  DRIFT_FRAMES,
  MAX_FILL_FRAMES,
  MAX_GAP_FRAMES,
  PcmPlayer,
  TARGET_FRAMES,
} from './pcm-player';

const QUANTUM = 128;
const PACKET = 480;

/** `frames` stereo frames whose left samples count up from `first`, right ones negated. */
function chunk(position: number, frames: number, first = position, flags = 0) {
  const pcm = new Uint8Array(frames * 4);
  const view = new DataView(pcm.buffer);
  for (let frame = 0; frame < frames; frame += 1) {
    const value = (first + frame) % 32_768;
    view.setInt16(frame * 4, value, true);
    view.setInt16(frame * 4 + 2, -value, true);
  }
  return { position, flags, pcm };
}

/** One render quantum, as the left channel's sample values (scaled back to integers). */
function pull(player: PcmPlayer, size = QUANTUM) {
  const left = new Float32Array(size);
  const right = new Float32Array(size);
  player.pull(left, right);
  return { left: [...left].map((sample) => Math.round(sample * 32_768)), right };
}

describe('PcmPlayer', () => {
  it('plays nothing until 60 ms are buffered, then plays them in order', () => {
    const player = new PcmPlayer();
    player.push(chunk(0, PACKET));
    expect(pull(player).left.every((sample) => sample === 0)).toBe(true);
    expect(player.playing).toBe(false);
    for (let position = PACKET; position < TARGET_FRAMES; position += PACKET) {
      player.push(chunk(position, PACKET));
    }
    const { left, right } = pull(player);
    expect(player.playing).toBe(true);
    expect(left.slice(0, 4)).toEqual([0, 1, 2, 3]);
    expect(right[1]).toBeCloseTo(-1 / 32_768);
  });

  it('plays silence after running dry, and primes again', () => {
    const player = new PcmPlayer();
    player.push(chunk(0, TARGET_FRAMES));
    for (let quanta = 0; quanta * QUANTUM < TARGET_FRAMES + QUANTUM; quanta += 1) {
      pull(player);
    }
    expect(player.stats.underruns).toBe(1);
    expect(player.playing).toBe(false);
    expect(player.buffered).toBe(0);
  });

  it('plays a short gap as silence, and starts over after a long one or a discontinuity', () => {
    const player = new PcmPlayer();
    player.push(chunk(0, TARGET_FRAMES));
    pull(player);
    player.push(chunk(TARGET_FRAMES + 100, PACKET));
    expect(player.buffered).toBe(TARGET_FRAMES - QUANTUM + 100 + PACKET);
    player.push(chunk(TARGET_FRAMES + 100 + PACKET + MAX_GAP_FRAMES + 1, PACKET));
    expect(player.buffered).toBe(PACKET);
    expect(player.stats.restarts).toBe(1);
    player.push(chunk(0, PACKET, 0, 1));
    expect(player.stats.restarts).toBe(2);
    player.push(chunk(0, PACKET));
    expect(player.stats.restarts).toBe(3);
  });

  it('lets the oldest sound go past 200 ms', () => {
    const player = new PcmPlayer();
    player.push(chunk(0, MAX_FILL_FRAMES + 1));
    expect(player.buffered).toBe(TARGET_FRAMES);
    expect(pull(player).left[0]).toBe(MAX_FILL_FRAMES + 1 - TARGET_FRAMES);
  });

  test.prop([
    fc.integer({ min: 1, max: 3 * CAPACITY_FRAMES }),
    fc.integer({ min: 0, max: 2 ** 40 }),
  ])('never holds more than its ring', (frames, position) => {
    const player = new PcmPlayer();
    player.push(chunk(position, frames));
    expect(player.buffered).toBeLessThanOrEqual(MAX_FILL_FRAMES);
  });

  // Each run simulates seconds of audio; a dozen ratios cover the range.
  test.prop([fc.double({ min: 0.995, max: 1.005, noNaN: true })], { numRuns: 12 })(
    'keeps latency near 60 ms whichever clock runs fast',
    (ratio) => {
      const player = new PcmPlayer();
      let position = 0;
      let owed = 0;
      // Six seconds: the helper sends 10 ms packets at `ratio` times the speaker's rate.
      for (let quantum = 0; quantum < (6 * 48_000) / QUANTUM; quantum += 1) {
        owed += QUANTUM * ratio;
        while (owed >= PACKET) {
          player.push(chunk(position, PACKET));
          position += PACKET;
          owed -= PACKET;
        }
        pull(player);
      }
      expect(player.buffered).toBeGreaterThan(TARGET_FRAMES - DRIFT_FRAMES - PACKET);
      expect(player.buffered).toBeLessThan(TARGET_FRAMES + DRIFT_FRAMES + PACKET);
      expect(player.stats.underruns).toBe(0);
    },
  );

  it('skips one frame while too full and holds one while too empty', () => {
    const full = new PcmPlayer();
    full.push(chunk(0, TARGET_FRAMES + DRIFT_FRAMES + 10));
    const skipped = pull(full);
    expect(full.stats.dropped).toBe(1);
    expect(skipped.left.at(-1)).toBe(QUANTUM - 1);
    expect(full.buffered).toBe(TARGET_FRAMES + DRIFT_FRAMES + 10 - QUANTUM - 1);
    const empty = new PcmPlayer();
    empty.push(chunk(0, TARGET_FRAMES));
    for (let quanta = 0; empty.buffered >= TARGET_FRAMES - DRIFT_FRAMES; quanta += 1) {
      pull(empty);
    }
    const held = pull(empty);
    expect(empty.stats.repeated).toBe(1);
    expect(held.left.at(-1)).toBe(held.left.at(-2));
  });
});
