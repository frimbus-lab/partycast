// The state of one server as the client knows it, and the pure functions that change it:
// an HTTP snapshot, then realtime frames (docs/spec/realtime.md). Messages themselves
// belong to the chat views; here they only move each channel's newest message id.

import type { Channel, Member, ReadState, ServerFrame } from '@partycast/protocol';

import type { ServerEvent } from '../connection/frames';
import type { RealtimeStatus } from '../connection/realtime';

/** How long a typing indicator lasts without another typing frame. */
export const TYPING_TTL_MS = 6_000;

export interface ServerState {
  readonly status: RealtimeStatus;
  /** Whether the HTTP snapshot for the current stream position has loaded. */
  readonly synced: boolean;
  readonly me: Member | undefined;
  readonly members: ReadonlyMap<number, Member>;
  /** In display order. */
  readonly channels: readonly Channel[];
  readonly readStates: ReadonlyMap<number, ReadState>;
  readonly online: ReadonlySet<number>;
  /** Channel id → member id → when the indicator expires (milliseconds). */
  readonly typing: ReadonlyMap<number, ReadonlyMap<number, number>>;
}

export interface Snapshot {
  readonly members: readonly Member[];
  readonly channels: readonly Channel[];
  readonly readStates: readonly ReadState[];
}

export const initialState: ServerState = {
  status: { state: 'connecting' },
  synced: false,
  me: undefined,
  members: new Map(),
  channels: [],
  readStates: new Map(),
  online: new Set(),
  typing: new Map(),
};

export function withStatus(state: ServerState, status: RealtimeStatus): ServerState {
  return { ...state, status };
}

/** Replaces what HTTP returned; presence and typing come only from realtime. */
export function applySnapshot(state: ServerState, snapshot: Snapshot): ServerState {
  const members = new Map(snapshot.members.map((member) => [member.id, member]));
  if (state.me && !members.has(state.me.id)) {
    members.set(state.me.id, state.me);
  }
  return {
    ...state,
    synced: true,
    members,
    channels: sortChannels(snapshot.channels.filter(isTextChannel)),
    readStates: new Map(snapshot.readStates.map((read) => [read.channelId, read])),
  };
}

/** Applies one frame; `now` (milliseconds) stamps typing indicators. */
export function applyFrame(state: ServerState, frame: ServerFrame, now: number): ServerState {
  if (frame.type === 'ready') {
    const members = upsert(state.members, frame.member.id, frame.member);
    return { ...state, me: frame.member, members, online: new Set(frame.online) };
  }
  return applyEvent(state, frame, now);
}

function applyEvent(state: ServerState, event: ServerEvent, now: number): ServerState {
  switch (event.type) {
    case 'memberJoined':
    case 'memberUpdated':
      return withMember(state, event.member);
    case 'presence':
      return { ...state, online: toggle(state.online, event.memberId, event.online) };
    case 'channelCreated':
    case 'channelUpdated':
      return isTextChannel(event.channel)
        ? withChannels(state, [
            ...state.channels.filter((c) => c.id !== event.channel.id),
            event.channel,
          ])
        : withoutChannel(state, event.channel.id);
    case 'channelDeleted':
      return withoutChannel(state, event.channelId);
    case 'readStateUpdated':
      return {
        ...state,
        readStates: upsert(state.readStates, event.readState.channelId, event.readState),
      };
    case 'typing':
      return withTyping(state, event.channelId, event.memberId, now + TYPING_TTL_MS);
    case 'messageCreated':
      return withMessage(state, event.message.channelId, event.message.id, event.message.authorId);
    default:
      return state;
  }
}

function withMember(state: ServerState, member: Member): ServerState {
  const me = state.me?.id === member.id ? member : state.me;
  return { ...state, me, members: upsert(state.members, member.id, member) };
}

function withChannels(state: ServerState, channels: readonly Channel[]): ServerState {
  return { ...state, channels: sortChannels(channels) };
}

function withoutChannel(state: ServerState, channelId: number): ServerState {
  return {
    ...withChannels(
      state,
      state.channels.filter((channel) => channel.id !== channelId),
    ),
    readStates: remove(state.readStates, channelId),
    typing: remove(state.typing, channelId),
  };
}

function withTyping(
  state: ServerState,
  channelId: number,
  memberId: number,
  until: number,
): ServerState {
  const typists = upsert(state.typing.get(channelId) ?? new Map<number, number>(), memberId, until);
  return { ...state, typing: upsert(state.typing, channelId, typists) };
}

/** A new message moves its channel's newest id and ends its author's typing indicator. */
function withMessage(
  state: ServerState,
  channelId: number,
  messageId: number,
  authorId: number | undefined,
): ServerState {
  const channels = state.channels.map((channel) =>
    channel.id === channelId && (channel.lastMessageId ?? 0) < messageId
      ? { ...channel, lastMessageId: messageId }
      : channel,
  );
  const typists = state.typing.get(channelId);
  const typing =
    typists && authorId !== undefined && typists.has(authorId)
      ? upsert(state.typing, channelId, remove(typists, authorId))
      : state.typing;
  return { ...state, channels, typing };
}

/** Members typing in `channelId` at `now`, by id. */
/**
 * Whether this client can show `channel`. A newer server may add kinds (voice comes in
 * Phase 3); until the client knows one, it is hidden, and a channel changed to an
 * unknown kind disappears.
 */
export function isTextChannel(channel: Channel): boolean {
  return (channel.kind as string) === 'text';
}

/** Drops typing indicators that have expired at `now`. */
export function pruneTyping(state: ServerState, now: number): ServerState {
  const typing = new Map<number, ReadonlyMap<number, number>>();
  for (const [channelId, typists] of state.typing) {
    const live = new Map([...typists].filter(([, until]) => until > now));
    if (live.size > 0) {
      typing.set(channelId, live);
    }
  }
  return { ...state, typing };
}

/** When the soonest typing indicator expires, if any is showing. */
export function nextTypingExpiry(state: ServerState): number | undefined {
  const times = [...state.typing.values()].flatMap((typists) => [...typists.values()]);
  return times.length === 0 ? undefined : Math.min(...times);
}

export function typingIn(state: ServerState, channelId: number, now: number): number[] {
  const typists = state.typing.get(channelId) ?? new Map<number, number>();
  return [...typists].filter(([, until]) => until > now).map(([memberId]) => memberId);
}

/** Whether `channel` has messages newer than the member's read position. */
export function isUnread(state: ServerState, channel: Channel): boolean {
  const lastRead = state.readStates.get(channel.id)?.lastReadId ?? 0;
  return (channel.lastMessageId ?? 0) > lastRead;
}

export function sortChannels(channels: readonly Channel[]): Channel[] {
  return [...channels].sort((a, b) => a.position - b.position || a.id - b.id);
}

function upsert<K, V>(map: ReadonlyMap<K, V>, key: K, value: V): Map<K, V> {
  return new Map(map).set(key, value);
}

function remove<K, V>(map: ReadonlyMap<K, V>, key: K): Map<K, V> {
  const copy = new Map(map);
  copy.delete(key);
  return copy;
}

function toggle<T>(set: ReadonlySet<T>, value: T, present: boolean): Set<T> {
  const copy = new Set(set);
  if (present) {
    copy.add(value);
  } else {
    copy.delete(value);
  }
  return copy;
}
