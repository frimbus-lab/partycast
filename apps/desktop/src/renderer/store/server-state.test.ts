import { fc, test } from '@fast-check/vitest';
import type { Channel } from '@partycast/protocol';
import { build, buildList, wire } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import type { ServerEvent, DeliveredFrame as ServerFrame } from '../connection/frames';
import { eventStream, ready, serverEvent } from '../test-support/frames';
import {
  applyFrame,
  applySnapshot,
  initialState,
  isUnread,
  nextTypingExpiry,
  presenceOf,
  pruneTyping,
  type ServerState,
  sortChannels,
  TYPING_TTL_MS,
  typingIn,
} from './server-state';

const NOW = 1_800_000_000_000;

const applyAll = (state: ServerState, frames: readonly ServerFrame[]) =>
  frames.reduce((current, frame) => applyFrame(current, frame, NOW), state);

/** The last event of `type` about `id`, as the server's newest event wins. */
function lastAbout<T extends ServerEvent['type']>(
  events: readonly ServerEvent[],
  types: readonly T[],
  id: (event: Extract<ServerEvent, { type: T }>) => number,
  target: number,
) {
  return events
    .filter(
      (event): event is Extract<ServerEvent, { type: T }> =>
        (types as readonly string[]).includes(event.type) &&
        id(event as Extract<ServerEvent, { type: T }>) === target,
    )
    .at(-1);
}

describe('applyFrame', () => {
  test.prop([ready(), eventStream])(
    'keeps channels sorted and unique, whatever the events',
    (hello, events) => {
      const state = applyAll(initialState, [hello, ...events]);
      expect(state.channels).toEqual(sortChannels(state.channels));
      expect(new Set(state.channels.map((channel) => channel.id)).size).toBe(state.channels.length);
    },
  );

  test.prop([ready(), eventStream, fc.integer({ min: 1, max: 6 })])(
    'shows each member as their newest event describes them',
    (hello, events, id) => {
      const state = applyAll(initialState, [hello, ...events]);
      const last = lastAbout(
        events,
        ['memberJoined', 'memberUpdated'],
        (event) => event.member.id,
        id,
      );
      const expected = last?.member ?? (hello.member.id === id ? hello.member : undefined);
      expect(state.members.get(id)).toEqual(expected);
      if (state.me?.id === id) {
        expect(state.me).toEqual(expected);
      }
    },
  );

  it('keeps a member whose picture is not a digest, showing initials instead', () => {
    const odd = { ...build('Member', { id: 2 }), avatar: '../../etc/passwd' };
    const fine = { ...build('Member', { id: 3 }), avatar: 'f'.repeat(64) };
    const state = applySnapshot(initialState, {
      members: [odd, fine],
      channels: [],
      readStates: [],
    });
    expect(state.members.get(2)).toEqual({ ...odd, avatar: undefined });
    expect(state.members.get(2)).not.toHaveProperty('avatar');
    expect(state.members.get(3)?.avatar).toBe('f'.repeat(64));
    const updated = applyFrame(state, { type: 'memberUpdated', seq: 1, member: odd }, NOW);
    expect(updated.members.get(2)).not.toHaveProperty('avatar');
  });

  test.prop([ready(), eventStream, fc.integer({ min: 1, max: 6 })])(
    'marks a member online as their newest presence says',
    (hello, events, id) => {
      const state = applyAll(initialState, [hello, ...events]);
      const last = lastAbout(events, ['presence'], (event) => event.memberId, id);
      expect(state.online.has(id)).toBe(last ? last.online : hello.online.includes(id));
    },
  );

  test.prop([ready(), eventStream, fc.integer({ min: 1, max: 6 })])(
    'removes a deleted channel and its read state, until either comes back',
    (hello, events, id) => {
      const state = applyAll(initialState, [hello, ...events]);
      const changes = events.filter(
        (event) =>
          (event.type === 'channelDeleted' && event.channelId === id) ||
          ((event.type === 'channelCreated' || event.type === 'channelUpdated') &&
            event.channel.id === id),
      );
      const deletion = changes.at(-1);
      if (deletion?.type === 'channelDeleted') {
        expect(state.channels.some((channel) => channel.id === id)).toBe(false);
        const after = events.slice(events.indexOf(deletion));
        const readAgain = after.some(
          (event) => event.type === 'readStateUpdated' && event.readState.channelId === id,
        );
        expect(state.readStates.has(id)).toBe(readAgain);
      }
    },
  );

  test.prop([ready(), serverEvent.filter((event) => event.type !== 'typing')])(
    'applies an event twice as once, so a replay is harmless',
    (hello, event) => {
      const once = applyAll(initialState, [hello, event]);
      expect(applyFrame(once, event, NOW)).toEqual(once);
    },
  );

  it('moves a channel’s newest message forward only', () => {
    const channel = build('Channel', { id: 1, kind: 'text', position: 0, lastMessageId: 10 });
    const state = applySnapshot(initialState, { members: [], channels: [channel], readStates: [] });
    const message = (id: number) => build('Message', { id, channelId: 1 });
    const older = applyFrame(state, { type: 'messageCreated', seq: 1, message: message(5) }, NOW);
    expect(older.channels[0]?.lastMessageId).toBe(10);
    const newer = applyFrame(older, { type: 'messageCreated', seq: 2, message: message(11) }, NOW);
    expect(newer.channels[0]?.lastMessageId).toBe(11);
    expect(
      applyFrame(newer, { type: 'messageDeleted', seq: 3, channelId: 1, messageId: 11 }, NOW),
    ).toBe(newer);
  });

  it('shows typing until it expires or the member’s message arrives', () => {
    const typing = applyFrame(
      initialState,
      { type: 'typing', seq: 1, channelId: 3, memberId: 7 },
      NOW,
    );
    expect(typingIn(typing, 3, NOW + TYPING_TTL_MS - 1)).toEqual([7]);
    expect(typingIn(typing, 3, NOW + TYPING_TTL_MS)).toEqual([]);
    expect(typingIn(typing, 4, NOW)).toEqual([]);
    const sent = applyFrame(
      typing,
      { type: 'messageCreated', seq: 2, message: build('Message', { channelId: 3, authorId: 7 }) },
      NOW,
    );
    expect(typingIn(sent, 3, NOW)).toEqual([]);
    const other = applyFrame(
      typing,
      { type: 'messageCreated', seq: 2, message: build('Message', { channelId: 3, authorId: 8 }) },
      NOW,
    );
    expect(typingIn(other, 3, NOW)).toEqual([7]);
  });
});

describe('channel kinds a newer server may add', () => {
  test.prop([fc.array(wire.arbitrary('Channel'), { maxLength: 8 })])(
    'sorts text and voice channels apart from a snapshot, and hides other kinds',
    (channels) => {
      const state = applySnapshot(initialState, {
        members: [],
        channels: channels as Channel[],
        readStates: [],
      });
      const ids = (kind: string) =>
        new Set(channels.filter((c) => c.kind === kind).map((c) => c.id));
      expect(new Set(state.channels.map((c) => c.id))).toEqual(ids('text'));
      expect(new Set(state.voiceChannels.map((c) => c.id))).toEqual(ids('voice'));
    },
  );

  it('ignores a channel created with an unknown kind and removes one changed to it', () => {
    const text = build('Channel', { id: 1, kind: 'text', position: 0 });
    const voice = wire.build('Channel', {
      id: 1,
      kind: 'hologram',
      lastMessageId: undefined,
    }) as Channel;
    const state = applySnapshot(initialState, {
      members: [],
      channels: [text],
      readStates: [build('ReadState', { channelId: 1 })],
    });
    const updated = applyFrame(state, { type: 'channelUpdated', seq: 1, channel: voice }, NOW);
    expect(updated.channels).toEqual([]);
    expect(updated.readStates.has(1)).toBe(false);
    const created = applyFrame(
      initialState,
      { type: 'channelCreated', seq: 1, channel: voice },
      NOW,
    );
    expect(created.channels).toEqual([]);
  });
});

describe('typing expiry', () => {
  it('knows when the soonest indicator expires, and prunes expired ones', () => {
    const one = applyFrame(
      initialState,
      { type: 'typing', seq: 1, channelId: 1, memberId: 7 },
      NOW,
    );
    const two = applyFrame(one, { type: 'typing', seq: 2, channelId: 2, memberId: 8 }, NOW + 1_000);
    expect(nextTypingExpiry(initialState)).toBeUndefined();
    expect(nextTypingExpiry(two)).toBe(NOW + TYPING_TTL_MS);
    const pruned = pruneTyping(two, NOW + TYPING_TTL_MS);
    expect([...pruned.typing.keys()]).toEqual([2]);
    expect(nextTypingExpiry(pruned)).toBe(NOW + 1_000 + TYPING_TTL_MS);
  });
});

describe('applySnapshot', () => {
  it('replaces members, channels and read states, keeping the signed-in member', () => {
    const me = build('Member', { id: 99 });
    const hello: ServerFrame = {
      type: 'ready',
      member: me,
      online: [99],
      cursor: { epoch: 'e', seq: 0 },
      resumed: false,
    };
    const members = buildList('Member', 2).map((member, index) => ({ ...member, id: index + 1 }));
    const channels = [
      build('Channel', { id: 2, kind: 'text', position: 1 }),
      build('Channel', { id: 1, kind: 'text', position: 1 }),
      build('Channel', { id: 3, kind: 'text', position: 0 }),
    ];
    const readStates = [build('ReadState', { channelId: 1 })];
    const state = applySnapshot(applyFrame(initialState, hello, NOW), {
      members,
      channels,
      readStates,
    });
    expect(state.synced).toBe(true);
    expect([...state.members.keys()]).toEqual([1, 2, 99]);
    expect(state.channels.map((channel) => channel.id)).toEqual([3, 1, 2]);
    expect(state.readStates.get(1)).toEqual(readStates[0]);
    expect(state.online).toEqual(new Set([99]));
  });
});

describe('isUnread', () => {
  it('compares the newest message with the read position', () => {
    const state = applySnapshot(initialState, {
      members: [],
      channels: [],
      readStates: [
        build('ReadState', { channelId: 1, lastReadId: 5 }),
        build('ReadState', { channelId: 2, lastReadId: undefined }),
      ],
    });
    expect(isUnread(state, build('Channel', { id: 1, lastMessageId: 5 }))).toBe(false);
    expect(isUnread(state, build('Channel', { id: 1, lastMessageId: 6 }))).toBe(true);
    expect(isUnread(state, build('Channel', { id: 2, lastMessageId: 1 }))).toBe(true);
    expect(isUnread(state, build('Channel', { id: 3, lastMessageId: undefined }))).toBe(false);
  });
});

describe('idle presence (realtime.md §4)', () => {
  const hello = (presences?: { memberId: number; status: string }[]) =>
    ({
      type: 'ready',
      member: build('Member', { id: 1 }),
      online: [1, 2, 3],
      cursor: { epoch: 'e', seq: 0 },
      resumed: false,
      ...(presences ? { presences } : {}),
    }) as ServerFrame;

  it('reads statuses from ready, treating unknown ones and older servers as online', () => {
    const state = applyFrame(
      initialState,
      hello([
        { memberId: 1, status: 'online' },
        { memberId: 2, status: 'idle' },
        { memberId: 3, status: 'away' },
      ]),
      NOW,
    );
    expect([1, 2, 3, 4].map((id) => presenceOf(state, id))).toEqual([
      'online',
      'idle',
      'online',
      'offline',
    ]);
    const older = applyFrame(initialState, hello(), NOW);
    expect([1, 2, 3].map((id) => presenceOf(older, id))).toEqual(['online', 'online', 'online']);
  });

  it('follows presence events, with or without a status', () => {
    const presence = (online: boolean, status?: string) =>
      ({ type: 'presence', seq: 1, memberId: 4, online, ...(status ? { status } : {}) }) as const;
    const steps = [
      presence(true, 'idle'),
      presence(true, 'online'),
      presence(true, 'idle'),
      presence(false, 'offline'),
      presence(true),
      presence(true, 'dnd'),
    ].map((frame) => frame as ServerFrame);
    let state = applyFrame(initialState, hello(), NOW);
    const seen = steps.map((frame) => {
      state = applyFrame(state, frame, NOW);
      return presenceOf(state, 4);
    });
    expect(seen).toEqual(['idle', 'online', 'idle', 'offline', 'online', 'online']);
  });

  test.prop([ready(), eventStream, fc.integer({ min: 1, max: 6 })])(
    'never shows an offline member as idle',
    (start, events, id) => {
      const state = applyAll(initialState, [start, ...events]);
      expect(state.idle.has(id) && !state.online.has(id)).toBe(false);
    },
  );
});

describe('mentions as they arrive', () => {
  const me = build('Member', { id: 1 });
  const channel = build('Channel', { id: 5, kind: 'text', position: 0, lastMessageId: 10 });
  const start = applyAll(
    applySnapshot(initialState, {
      members: [me],
      channels: [channel],
      readStates: [build('ReadState', { channelId: 5, lastReadId: 10, mentions: 1 })],
    }),
    [{ type: 'ready', member: me, online: [1], cursor: { epoch: 'e', seq: 0 }, resumed: false }],
  );
  const created = (overrides: Parameters<typeof build<'Message'>>[1]) =>
    ({
      type: 'messageCreated',
      seq: 1,
      message: build('Message', { channelId: 5, authorId: 2, mentions: [1], ...overrides }),
    }) as ServerFrame;

  it('counts a new message that mentions the member, once', () => {
    const once = applyFrame(start, created({ id: 11 }), NOW);
    expect(once.readStates.get(5)?.mentions).toBe(2);
    expect(applyFrame(once, created({ id: 11 }), NOW)).toEqual(once);
  });

  it.each([
    ['their own message', { id: 11, authorId: 1 }],
    ['a message for someone else', { id: 11, mentions: [3] }],
    ['a message the snapshot already counted', { id: 9 }],
    ['a message in an unknown channel', { id: 11, channelId: 6 }],
  ])('does not count %s', (_, overrides) => {
    expect(applyFrame(start, created(overrides), NOW).readStates).toBe(start.readStates);
  });

  it('starts a read state for a channel that had none', () => {
    const empty = applySnapshot(start, { members: [me], channels: [channel], readStates: [] });
    expect(applyFrame(empty, created({ id: 12 }), NOW).readStates.get(5)).toEqual({
      channelId: 5,
      mentions: 1,
    });
  });
});
