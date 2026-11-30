import { fc, test } from '@fast-check/vitest';
import { describe, expect, it, vi } from 'vitest';

import {
  ActivityMonitor,
  HOLD_MS,
  type LevelSource,
  nextActivity,
  SAMPLE_MS,
  SILENT,
  speakersOf,
} from './voice-activity';

describe('voice activity', () => {
  it('turns on at the first loud sample, and holds through short gaps', () => {
    const on = nextActivity(SILENT, 0.05, 1000);
    expect(on).toEqual({ speaking: true, lastActiveAt: 1000 });
    expect(nextActivity(on, 0.02, 1050)).toEqual({ speaking: true, lastActiveAt: 1050 });
    expect(nextActivity(on, 0, 1000 + HOLD_MS)).toBe(on);
    expect(nextActivity(on, 0, 1001 + HOLD_MS)).toBe(SILENT);
  });

  it('does not start on a level that only keeps speech going', () => {
    expect(nextActivity(SILENT, 0.02, 0)).toBe(SILENT);
  });

  test.prop([fc.double({ min: 0, max: 0.0249, noNaN: true }), fc.nat()])(
    'never starts below the attack level',
    (level, at) => {
      expect(nextActivity(SILENT, level, at).speaking).toBe(false);
    },
  );

  it('adds what LiveKit says to what is heard, once each', () => {
    expect(speakersOf(['2', '3'], new Set(['3', '1']))).toEqual(['2', '3', '1']);
  });
});

describe('the activity monitor', () => {
  function setup() {
    let tick: ((at: number) => void) | undefined;
    const stopTicking = vi.fn();
    const ticker = vi.fn((ms: number, run: (at: number) => void) => {
      expect(ms).toBe(SAMPLE_MS);
      tick = run;
      return stopTicking;
    });
    const changed = vi.fn<(speaking: ReadonlySet<string>) => void>();
    const monitor = new ActivityMonitor(changed, ticker);
    const source = (levels: number[]) => ({
      level: () => levels.shift() ?? 0,
      stop: vi.fn<LevelSource['stop']>(),
    });
    return { monitor, changed, ticker, stopTicking, source, tick: (at: number) => tick?.(at) };
  }

  it('says who speaks when it changes, and ticks only while it follows someone', () => {
    const { monitor, changed, ticker, stopTicking, source, tick } = setup();
    const ana = source([0.1, 0.1, 0]);
    monitor.add('1', ana);
    monitor.add('2', source([0, 0.1]));
    expect(ticker).toHaveBeenCalledOnce();
    tick(0);
    expect(changed).toHaveBeenLastCalledWith(new Set(['1']));
    tick(50);
    expect(changed).toHaveBeenLastCalledWith(new Set(['1', '2']));
    tick(100);
    expect(changed).toHaveBeenCalledTimes(2);
    monitor.remove('1');
    expect(ana.stop).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenLastCalledWith(new Set(['2']));
    monitor.stop();
    expect(stopTicking).toHaveBeenCalledOnce();
    monitor.remove('3');
  });

  it('replaces a microphone followed again, as when it reopens', () => {
    const { monitor, source } = setup();
    const before = source([]);
    monitor.add('1', before);
    monitor.add('1', source([]));
    expect(before.stop).toHaveBeenCalledOnce();
  });
});
