import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import type { DeliveredFrame } from '../connection/frames';
import { applyFrame, initialState, presenceOf, type ServerState, typingIn } from './server-state';

const NOW = 1_800_000_000_000;
const ME = build('Member', { id: 1, nickname: 'Ana' });
const CARLA = build('Member', { id: 3, nickname: 'Carla' });

const apply = (state: ServerState, ...frames: DeliveredFrame[]) =>
  frames.reduce((current, frame) => applyFrame(current, frame, NOW), state);

function withCarla(): ServerState {
  return apply(
    initialState,
    {
      type: 'ready',
      member: ME,
      online: [1, 3],
      cursor: { epoch: 'e', seq: 0 },
      resumed: false,
      voice: [
        {
          memberId: 3,
          channelId: 9,
          selfMute: false,
          selfDeaf: false,
          video: false,
          screen: false,
        },
      ],
    },
    { type: 'memberJoined', seq: 1, member: CARLA },
    { type: 'typing', seq: 2, channelId: 5, memberId: 3 },
  );
}

describe('members leaving or removed (chat.md §9)', () => {
  it('drops a removed member from the list, presence, typing and voice', () => {
    const state = apply(withCarla(), { type: 'memberRemoved', seq: 3, memberId: 3 });
    expect(state.members.has(3)).toBe(false);
    expect(presenceOf(state, 3)).toBe('offline');
    expect(typingIn(state, 5, NOW)).toEqual([]);
    expect(state.voice.has(3)).toBe(false);
  });

  it('keeps the signed-in member: their connection closing says why', () => {
    const state = apply(withCarla(), { type: 'memberRemoved', seq: 3, memberId: 1 });
    expect(state.me).toEqual(ME);
    expect(state.members.has(1)).toBe(true);
  });
});

describe('the server’s profile (chat.md §8)', () => {
  it('follows serverUpdated, ignoring an icon that is not a digest', () => {
    const icon = 'b'.repeat(64);
    const set = apply(withCarla(), { type: 'serverUpdated', seq: 3, server: { icon } });
    expect(set.server).toEqual({ icon });
    const odd = apply(set, { type: 'serverUpdated', seq: 4, server: { icon: '../x' } });
    expect(odd.server).toEqual({});
  });
});
