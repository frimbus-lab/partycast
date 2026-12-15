// Realtime frames from the @partycast/testing factories. Ids come from small ranges, so
// generated sequences touch the same members and channels again and again.

import { fc } from '@fast-check/vitest';
import type { PresenceStatus, ServerFrame, VoiceState } from '@partycast/protocol';
import { arbitrary } from '@partycast/testing';

import type { ServerEvent } from '../connection/frames';

const id = fc.integer({ min: 1, max: 6 });
const seq = fc.integer({ min: 1, max: 1_000_000 });

const member = fc
  .tuple(arbitrary('Member'), id)
  .map(([value, memberId]) => ({ ...value, id: memberId }));
const channel = fc
  .tuple(arbitrary('Channel'), id)
  .map(([value, channelId]) => ({ ...value, id: channelId }));
const message = fc
  .tuple(arbitrary('Message'), id, fc.option(id, { nil: undefined }))
  .map(([value, channelId, authorId]) => {
    const { authorId: _, ...rest } = value;
    return authorId === undefined ? { ...rest, channelId } : { ...rest, channelId, authorId };
  });
const readState = fc
  .tuple(arbitrary('ReadState'), id)
  .map(([value, channelId]) => ({ ...value, channelId }));

/** A voice state (voice.md §3), from the protocol type's fields. */
export const voiceState: fc.Arbitrary<VoiceState> = fc.record({
  memberId: id,
  channelId: id,
  selfMute: fc.boolean(),
  selfDeaf: fc.boolean(),
  video: fc.boolean(),
  screen: fc.boolean(),
});

const status = fc.constantFrom<PresenceStatus>('online', 'idle', 'offline');

export const serverEvent: fc.Arbitrary<ServerEvent> = fc.oneof(
  fc.record({ type: fc.constant('memberJoined' as const), seq, member }),
  fc.record({ type: fc.constant('memberUpdated' as const), seq, member }),
  // `status` is absent from servers that predate idle presence.
  fc.record(
    { type: fc.constant('presence' as const), seq, memberId: id, online: fc.boolean(), status },
    { requiredKeys: ['type', 'seq', 'memberId', 'online'] },
  ),
  fc.record({ type: fc.constant('channelCreated' as const), seq, channel }),
  fc.record({ type: fc.constant('channelUpdated' as const), seq, channel }),
  fc.record({ type: fc.constant('channelDeleted' as const), seq, channelId: id }),
  fc.record({ type: fc.constant('readStateUpdated' as const), seq, readState }),
  fc.record({ type: fc.constant('typing' as const), seq, channelId: id, memberId: id }),
  fc.record({ type: fc.constant('messageCreated' as const), seq, message }),
  fc.record({ type: fc.constant('messageUpdated' as const), seq, message }),
  fc.record({ type: fc.constant('messageDeleted' as const), seq, channelId: id, messageId: id }),
  fc.record({ type: fc.constant('voiceJoined' as const), seq, voiceState }),
  fc.record({ type: fc.constant('voiceUpdated' as const), seq, voiceState }),
  fc.record({ type: fc.constant('voiceLeft' as const), seq, memberId: id, channelId: id }),
);

export const ready = (resumed = false, cursorSeq = 0) =>
  fc.record(
    {
      type: fc.constant('ready' as const),
      member,
      online: fc.uniqueArray(id),
      // Any member's status, whether or not `online` lists them: a client trusts neither.
      presences: fc.array(fc.record({ memberId: id, status }), { maxLength: 6 }),
      cursor: fc.record({ epoch: fc.constantFrom('one', 'two'), seq: fc.constant(cursorSeq) }),
      resumed: fc.constant(resumed),
      voice: fc.array(voiceState, { maxLength: 4 }),
    },
    { requiredKeys: ['type', 'member', 'online', 'cursor', 'resumed', 'voice'] },
  ) satisfies fc.Arbitrary<ServerFrame>;

/** Events with strictly increasing `seq`, as one server stream delivers them. */
export const eventStream = fc
  .array(serverEvent, { maxLength: 40 })
  .map((events) => events.map((event, index) => ({ ...event, seq: index + 1 })));
