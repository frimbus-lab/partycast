import { describe, expect, it } from 'vitest';

import { FakeClock } from '../test-support/clock';
import { MARK_READ_INTERVAL_MS, ReadMarker } from './read-marker';

function marker() {
  const clock = new FakeClock();
  const sent: number[] = [];
  return { clock, sent, marker: new ReadMarker(clock, (id) => sent.push(id)) };
}

describe('ReadMarker', () => {
  it('marks at once, then at most once per interval, with the newest id', () => {
    const { clock, sent, marker: read } = marker();
    read.mark(5);
    read.mark(6);
    read.mark(9);
    read.mark(7);
    expect(sent).toEqual([5]);
    clock.advance(MARK_READ_INTERVAL_MS - 1);
    expect(sent).toEqual([5]);
    clock.advance(1);
    expect(sent).toEqual([5, 9]);
    clock.advance(MARK_READ_INTERVAL_MS);
    read.mark(10);
    expect(sent).toEqual([5, 9, 10]);
  });

  it('never marks an older position again', () => {
    const { sent, marker: read } = marker();
    read.mark(5);
    read.mark(5);
    read.mark(3);
    expect(sent).toEqual([5]);
  });

  it('sends a waiting mark at once when stopped, as the reader leaves the channel', () => {
    const { clock, sent, marker: read } = marker();
    read.mark(5);
    read.mark(6);
    read.stop();
    expect(sent).toEqual([5, 6]);
    clock.advance(MARK_READ_INTERVAL_MS * 2);
    expect(sent).toEqual([5, 6]);
    expect(clock.pending()).toEqual([]);
    read.stop();
    expect(sent).toEqual([5, 6]);
  });
});
