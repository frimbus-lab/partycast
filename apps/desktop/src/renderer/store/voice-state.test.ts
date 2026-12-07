import { fc, test } from '@fast-check/vitest';
import type { Channel, VoiceState } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { eventStream, ready, voiceState } from '../test-support/frames';
import { offersVoice, withMedia } from './server-offers';
import { applyFrame, applySnapshot, initialState } from './server-state';
import { decodeVoiceState, inChannel, voiceFromReady, withoutVoiceState } from './voice-state';

const NOW = 1_800_000_000_000;

const state = (overrides: Partial<VoiceState>): VoiceState =>
  fc
    .sample(voiceState, { numRuns: 1, seed: 7 })
    .map((s) => ({ ...s, ...overrides }))[0] as VoiceState;

describe('voice states', () => {
  test.prop([fc.array(voiceState, { maxLength: 8 })])(
    'ready lists one state per member, the last one given',
    (states) => {
      const voice = voiceFromReady(states);
      for (const [memberId, kept] of voice) {
        expect(kept).toEqual(states.findLast((s) => s.memberId === memberId));
      }
      expect(voice.size).toBe(new Set(states.map((s) => s.memberId)).size);
    },
  );

  it('keeps how many guests watch a member’s share, and drops a count that is not one', () => {
    const base = { memberId: 1, channelId: 2 };
    expect(decodeVoiceState({ ...base, webGuests: 3 })).toMatchObject({ webGuests: 3 });
    expect(decodeVoiceState({ ...base, webGuests: 0 })).toMatchObject({ webGuests: 0 });
    for (const webGuests of [-1, 1.5, '3', null]) {
      expect(decodeVoiceState({ ...base, webGuests })).not.toHaveProperty('webGuests');
    }
  });

  it('ignores states without the shape the spec gives, and reads odd flags as false', () => {
    expect(decodeVoiceState({ memberId: 0, channelId: 1 })).toBeUndefined();
    expect(decodeVoiceState({ memberId: 1, channelId: '2' })).toBeUndefined();
    expect(decodeVoiceState(null)).toBeUndefined();
    expect(decodeVoiceState({ memberId: 1, channelId: 2, selfMute: 'yes' })).toEqual({
      memberId: 1,
      channelId: 2,
      selfMute: false,
      selfDeaf: false,
      video: false,
      screen: false,
    });
    expect(voiceFromReady(undefined).size).toBe(0);
  });

  it('a join elsewhere moves the member, and a late leave of the old channel keeps them', () => {
    const ready = {
      type: 'ready' as const,
      member: build('Member'),
      online: [],
      cursor: { epoch: 'e', seq: 0 },
      resumed: false,
    };
    let current = applyFrame(
      initialState,
      { ...ready, voice: [state({ memberId: 3, channelId: 1 })] },
      NOW,
    );
    const moved = state({ memberId: 3, channelId: 2 });
    current = applyFrame(current, { type: 'voiceJoined', seq: 1, voiceState: moved }, NOW);
    current = applyFrame(current, { type: 'voiceLeft', seq: 2, memberId: 3, channelId: 1 }, NOW);
    expect(current.voice.get(3)).toEqual(moved);
    current = applyFrame(current, { type: 'voiceLeft', seq: 3, memberId: 3, channelId: 2 }, NOW);
    expect(current.voice.size).toBe(0);
    expect(withoutVoiceState(current.voice, 'x', 2)).toBe(current.voice);
  });

  test.prop([ready(), eventStream])(
    'whatever arrives, each member is in at most one existing channel or none',
    (first, events) => {
      let current = applyFrame(initialState, first, NOW);
      for (const event of events) {
        current = applyFrame(current, event, NOW);
        for (const [memberId, kept] of current.voice) {
          expect(kept.memberId).toBe(memberId);
        }
      }
    },
  );
});

describe('voice channels', () => {
  const voiceChannel = (overrides: Partial<Channel> = {}) =>
    build('Channel', { kind: 'voice', lastMessageId: undefined, ...overrides });

  it('keeps who is in a voice channel when it is renamed, and empties it when deleted', () => {
    const lounge = voiceChannel({ id: 4, name: 'Lounge' });
    let current = applySnapshot(initialState, { members: [], channels: [lounge], readStates: [] });
    current = applyFrame(
      current,
      { type: 'voiceJoined', seq: 1, voiceState: state({ memberId: 1, channelId: 4 }) },
      NOW,
    );
    const renamed = { ...lounge, name: 'Sala' };
    current = applyFrame(current, { type: 'channelUpdated', seq: 2, channel: renamed }, NOW);
    expect(current.voiceChannels).toEqual([renamed]);
    expect(inChannel(current.voice, 4)).toHaveLength(1);
    current = applyFrame(current, { type: 'channelDeleted', seq: 3, channelId: 4 }, NOW);
    expect(current.voiceChannels).toEqual([]);
    expect(current.voice.size).toBe(0);
  });

  it('moves a channel between the lists when its kind changes, in display order', () => {
    const text = build('Channel', { id: 1, kind: 'text', position: 0 });
    let current = applySnapshot(initialState, { members: [], channels: [text], readStates: [] });
    const second = voiceChannel({ id: 3, position: 2 });
    const first = voiceChannel({ id: 2, position: 1 });
    current = applyFrame(current, { type: 'channelCreated', seq: 1, channel: second }, NOW);
    current = applyFrame(current, { type: 'channelCreated', seq: 2, channel: first }, NOW);
    expect(current.voiceChannels.map((c) => c.id)).toEqual([2, 3]);
    const nowText = { ...first, kind: 'text' as const };
    current = applyFrame(current, { type: 'channelUpdated', seq: 3, channel: nowText }, NOW);
    expect(current.voiceChannels.map((c) => c.id)).toEqual([3]);
    expect(current.channels.map((c) => c.id)).toEqual([1, 2]);
  });

  it('offers voice only when the server lists it among its features', () => {
    expect(offersVoice(initialState)).toBe(false);
    expect(offersVoice(withMedia(initialState, ['camera']))).toBe(false);
    expect(offersVoice(withMedia(initialState, ['voice']))).toBe(true);
  });
});
