// Moving a channel one place up or down the list (docs/spec/chat.md §2: channels are shown
// by `position`, then id). Pure: it says which positions to set, and the views send them.

import type { Channel } from '@partycast/protocol';

import { sortChannels } from '../store/server-state';

export interface ChannelMove {
  readonly id: number;
  readonly position: number;
}

/**
 * The positions that move channel `id` of `channels` (in display order) one place up
 * (`-1`) or down (`1`): its neighbour's and its own swapped when that is enough, otherwise
 * every channel renumbered from 0. Nothing when it is already at that end.
 */
export function moveChannel(
  channels: readonly Channel[],
  id: number,
  offset: -1 | 1,
): ChannelMove[] {
  const index = channels.findIndex((channel) => channel.id === id);
  const channel = channels[index];
  const neighbour = channels[index + offset];
  if (!channel || !neighbour) {
    return [];
  }
  const wanted = channels.map((c) => c.id);
  [wanted[index], wanted[index + offset]] = [neighbour.id, channel.id];
  const swap = [
    { id: channel.id, position: neighbour.position },
    { id: neighbour.id, position: channel.position },
  ];
  return ordersAs(channels, swap, wanted) ? swap : renumber(channels, wanted);
}

/** Whether `moves` put `channels` in the order of `wanted` ids. */
function ordersAs(
  channels: readonly Channel[],
  moves: readonly ChannelMove[],
  wanted: readonly number[],
): boolean {
  const moved = new Map(moves.map((move) => [move.id, move.position]));
  const order = sortChannels(
    channels.map((c) => ({ ...c, position: moved.get(c.id) ?? c.position })),
  );
  return order.every((c, index) => c.id === wanted[index]);
}

/** Positions 0, 1, 2… in the order of `wanted`, for the channels not already there. */
function renumber(channels: readonly Channel[], wanted: readonly number[]): ChannelMove[] {
  const current = new Map(channels.map((c) => [c.id, c.position]));
  return wanted
    .map((id, position) => ({ id, position }))
    .filter((move) => current.get(move.id) !== move.position);
}
