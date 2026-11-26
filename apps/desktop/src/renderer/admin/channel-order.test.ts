import { fc, test } from '@fast-check/vitest';
import type { Channel } from '@partycast/protocol';
import { arbitrary, build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { sortChannels } from '../store/server-state';
import { moveChannel } from './channel-order';

const at = (id: number, position: number) => build('Channel', { id, position });

/** The channels after applying `moves`, in display order. */
function apply(channels: readonly Channel[], moves: ReturnType<typeof moveChannel>) {
  const position = new Map(moves.map((move) => [move.id, move.position]));
  return sortChannels(channels.map((c) => ({ ...c, position: position.get(c.id) ?? c.position })));
}

describe('moveChannel', () => {
  it('swaps the positions of neighbours', () => {
    const channels = [at(1, 0), at(2, 1), at(3, 2)];
    expect(moveChannel(channels, 2, -1)).toEqual([
      { id: 2, position: 0 },
      { id: 1, position: 1 },
    ]);
    expect(moveChannel(channels, 2, 1)).toEqual([
      { id: 2, position: 2 },
      { id: 3, position: 1 },
    ]);
  });

  it('moves nothing past either end, nor a channel it does not know', () => {
    const channels = [at(1, 0), at(2, 1)];
    expect(moveChannel(channels, 1, -1)).toEqual([]);
    expect(moveChannel(channels, 2, 1)).toEqual([]);
    expect(moveChannel(channels, 9, 1)).toEqual([]);
  });

  it('renumbers when equal positions make a swap ambiguous', () => {
    const channels = sortChannels([at(1, 0), at(2, 0), at(3, 0)]);
    const moves = moveChannel(channels, 3, -1);
    expect(apply(channels, moves).map((c) => c.id)).toEqual([1, 3, 2]);
  });

  const listed = fc
    .uniqueArray(arbitrary('Channel'), { minLength: 1, maxLength: 8, selector: (c) => c.id })
    .map((channels) => sortChannels(channels.map((c) => ({ ...c, position: c.position % 4 }))));

  test.prop([listed, fc.nat(), fc.constantFrom<-1 | 1>(-1, 1)])(
    'moves exactly that channel one place, within the allowed positions',
    (channels, pick, offset) => {
      const index = pick % channels.length;
      const id = channels[index]?.id ?? 0;
      const target = index + offset;
      const expected = channels.map((c) => c.id);
      if (target >= 0 && target < channels.length) {
        [expected[index], expected[target]] = [expected[target] ?? 0, id];
      }
      const moves = moveChannel(channels, id, offset);
      expect(apply(channels, moves).map((c) => c.id)).toEqual(expected);
      for (const move of moves) {
        expect(move.position).toBeLessThanOrEqual(65_535);
      }
    },
  );
});
