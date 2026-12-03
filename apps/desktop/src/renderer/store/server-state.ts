// The state of one server as the client knows it, and the pure functions that change it:
// an HTTP snapshot, then realtime frames (docs/spec/realtime.md). Messages themselves
// belong to the chat views; here they only move each channel's newest message id.

import type {
  Channel,
  MediaFeature,
  Member,
  Message,
  PresenceStatus,
  ReadState,
  ServerProfile,
} from '@partycast/protocol';

import type { DeliveredFrame, ServerEvent } from '../connection/frames';
import type { RealtimeStatus } from '../connection/realtime-status';
import { cleanMember, cleanServer } from './snapshot';
import {
  NO_VOICE,
  type VoiceStates,
  voiceFromReady,
  withoutVoiceChannel,
  withoutVoiceState,
  withVoiceState,
} from './voice-state';

/** How long a typing indicator lasts without another typing frame. */
export const TYPING_TTL_MS = 6_000;

export interface ServerState {
  readonly status: RealtimeStatus;
  /** Whether the HTTP snapshot for the current stream position has loaded. */
  readonly synced: boolean;
  readonly me: Member | undefined;
  readonly members: ReadonlyMap<number, Member>;
  /** Text channels, in display order. */
  readonly channels: readonly Channel[];
  /** Voice channels, in display order; shown only when the server offers voice. */
  readonly voiceChannels: readonly Channel[];
  /** Who is in which voice channel (docs/spec/voice.md §3). */
  readonly voice: VoiceStates;
  /** The media features the server offered at the latest sign-in; none is chat only. */
  readonly media: readonly MediaFeature[];
  readonly readStates: ReadonlyMap<number, ReadState>;
  /** Members whose status is not `offline`, idle ones included. */
  readonly online: ReadonlySet<number>;
  /** Of `online`, the members who are idle. */
  readonly idle: ReadonlySet<number>;
  /** Channel id → member id → when the indicator expires (milliseconds). */
  readonly typing: ReadonlyMap<number, ReadonlyMap<number, number>>;
  /** The community's own profile: its icon and welcome channel (chat.md §8). */
  readonly server: ServerProfile;
  /**
   * Whether the server has new members and invitation approval (ADR 0024): it answers
   * `GET /server`, which arrived in the same release. `undefined` until that is known.
   */
  readonly approvals: boolean | undefined;
  /** Whether the server takes recovery links (`identity.features`, chat.md §12). */
  readonly recoveryLinks: boolean;
}

export interface Counts {
  readonly channels: readonly Channel[];
  readonly readStates: readonly ReadState[];
}

export interface Snapshot extends Counts {
  readonly members: readonly Member[];
}

export const initialState: ServerState = {
  status: { state: 'connecting', since: 0 },
  synced: false,
  me: undefined,
  members: new Map(),
  channels: [],
  voiceChannels: [],
  voice: NO_VOICE,
  media: [],
  readStates: new Map(),
  online: new Set(),
  idle: new Set(),
  typing: new Map(),
  server: {},
  approvals: undefined,
  recoveryLinks: false,
};

export function withStatus(state: ServerState, status: RealtimeStatus): ServerState {
  return { ...state, status };
}

/** Replaces what HTTP returned; presence and typing come only from realtime. */
export function applySnapshot(state: ServerState, snapshot: Snapshot): ServerState {
  const members = new Map(snapshot.members.map((member) => [member.id, cleanMember(member)]));
  if (state.me && !members.has(state.me.id)) {
    members.set(state.me.id, state.me);
  }
  return { ...applyCounts(state, snapshot), synced: true, members };
}

/** Replaces the channels and read states, from which unread and mention badges come. */
export function applyCounts(state: ServerState, counts: Counts): ServerState {
  return {
    ...state,
    channels: sortChannels(counts.channels.filter(isTextChannel)),
    voiceChannels: sortChannels(counts.channels.filter(isVoiceChannel)),
    readStates: new Map(counts.readStates.map((read) => [read.channelId, read])),
  };
}

/**
 * Whether deleting message `messageId` of `channelId` may change the badges: it was unread,
 * so it may have been the newest message or one that mentioned the member. Only the server
 * knows the new newest (`max(id)`) and the remaining mentions.
 */
export function deletionChangesCounts(
  state: ServerState,
  channelId: number,
  messageId: number,
): boolean {
  const known = state.channels.some((channel) => channel.id === channelId);
  return known && messageId > (state.readStates.get(channelId)?.lastReadId ?? 0);
}

/** Applies one frame; `now` (milliseconds) stamps typing indicators. */
export function applyFrame(state: ServerState, frame: DeliveredFrame, now: number): ServerState {
  if (frame.type === 'ready') {
    const me = cleanMember(frame.member);
    const members = upsert(state.members, me.id, me);
    // Servers that predate idle presence send no `presences`: everyone listed is online.
    const idle = (frame.presences ?? [])
      .filter((presence) => (presence.status as string) === 'idle')
      .map((presence) => presence.memberId);
    const online = new Set(frame.online);
    const voice = voiceFromReady(frame.voice);
    return { ...state, me, members, online, idle: new Set(idle), voice };
  }
  return applyEvent(state, frame, now);
}

function applyEvent(state: ServerState, event: ServerEvent, now: number): ServerState {
  switch (event.type) {
    case 'memberJoined':
    case 'memberUpdated':
      return withMember(state, event.member);
    case 'memberRemoved':
      return withoutMember(state, event.memberId);
    case 'serverUpdated':
      return { ...state, server: cleanServer(event.server) };
    case 'presence':
      return withPresence(state, event.memberId, presenceStatus(event));
    case 'channelCreated':
    case 'channelUpdated':
      return withChannel(state, event.channel);
    case 'channelDeleted':
      return withoutChannel(state, event.channelId);
    case 'voiceJoined':
    case 'voiceUpdated':
      return { ...state, voice: withVoiceState(state.voice, event.voiceState) };
    case 'voiceLeft':
      return { ...state, voice: withoutVoiceState(state.voice, event.memberId, event.channelId) };
    case 'readStateUpdated':
      return {
        ...state,
        readStates: upsert(state.readStates, event.readState.channelId, event.readState),
      };
    case 'typing':
      return withTyping(state, event.channelId, event.memberId, now + TYPING_TTL_MS);
    case 'messageCreated':
      return withMessage(state, event.message);
    default:
      return state;
  }
}

function withMember(state: ServerState, received: Member): ServerState {
  const member = cleanMember(received);
  const me = state.me?.id === member.id ? member : state.me;
  return { ...state, me, members: upsert(state.members, member.id, member) };
}

/**
 * A member who left or was removed (chat.md §9): gone from the list, presence, typing and
 * voice. Their messages stay and show as a former member's. The member's own removal is
 * followed by the connection closing, which says why.
 */
function withoutMember(state: ServerState, memberId: number): ServerState {
  if (state.me?.id === memberId) {
    return state;
  }
  const typing = new Map([...state.typing].map(([id, typists]) => [id, remove(typists, memberId)]));
  return {
    ...state,
    members: remove(state.members, memberId),
    online: toggle(state.online, memberId, false),
    idle: toggle(state.idle, memberId, false),
    typing,
    voice: withoutVoiceState(state.voice, memberId, state.voice.get(memberId)?.channelId),
  };
}

function withChannels(state: ServerState, channels: readonly Channel[]): ServerState {
  return { ...state, channels: sortChannels(channels) };
}

/** A created or changed channel, in the list of its kind; one of an unknown kind goes. */
function withChannel(state: ServerState, channel: Channel): ServerState {
  const others = (list: readonly Channel[]) => list.filter((c) => c.id !== channel.id);
  const channels = others(state.channels);
  const voiceChannels = others(state.voiceChannels);
  if (isTextChannel(channel)) {
    return { ...state, voiceChannels, channels: sortChannels([...channels, channel]) };
  }
  if (isVoiceChannel(channel)) {
    return { ...state, channels, voiceChannels: sortChannels([...voiceChannels, channel]) };
  }
  return withoutChannel(state, channel.id);
}

function withoutChannel(state: ServerState, channelId: number): ServerState {
  return {
    ...withChannels(
      state,
      state.channels.filter((channel) => channel.id !== channelId),
    ),
    voiceChannels: state.voiceChannels.filter((channel) => channel.id !== channelId),
    voice: withoutVoiceChannel(state.voice, channelId),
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

/** The status a `presence` event gives; unknown statuses read as `online` (§4). */
function presenceStatus(event: { online: boolean; status?: PresenceStatus }): PresenceStatus {
  if (!event.online) {
    return 'offline';
  }
  return (event.status as string) === 'idle' ? 'idle' : 'online';
}

function withPresence(state: ServerState, memberId: number, status: PresenceStatus): ServerState {
  return {
    ...state,
    online: toggle(state.online, memberId, status !== 'offline'),
    idle: toggle(state.idle, memberId, status === 'idle'),
  };
}

/** A member's status: `offline` unless they have a connection. */
export function presenceOf(state: ServerState, memberId: number): PresenceStatus {
  if (!state.online.has(memberId)) {
    return 'offline';
  }
  return state.idle.has(memberId) ? 'idle' : 'online';
}

/**
 * A new message moves its channel's newest id, ends its author's typing indicator and,
 * when it mentions the member unread, counts in their read state: the server tells a
 * member only about their own read position, not about mentions as they arrive. Only a
 * message newer than the channel's newest counts, so a replayed event counts once, and
 * one the snapshot already counted does not count again.
 */
function withMessage(state: ServerState, message: Message): ServerState {
  const { channelId, id, authorId } = message;
  const channel = state.channels.find((candidate) => candidate.id === channelId);
  const isNew = channel !== undefined && (channel.lastMessageId ?? 0) < id;
  const channels = state.channels.map((candidate) =>
    isNew && candidate === channel ? { ...candidate, lastMessageId: id } : candidate,
  );
  const typists = state.typing.get(channelId);
  const typing =
    typists && authorId !== undefined && typists.has(authorId)
      ? upsert(state.typing, channelId, remove(typists, authorId))
      : state.typing;
  const readStates = isNew ? withMention(state, message) : state.readStates;
  return { ...state, channels, typing, readStates };
}

function withMention(state: ServerState, message: Message): ReadonlyMap<number, ReadState> {
  const me = state.me?.id;
  const read = state.readStates.get(message.channelId) ?? {
    channelId: message.channelId,
    mentions: 0,
  };
  const counts =
    me !== undefined &&
    message.authorId !== me &&
    message.mentions.includes(me) &&
    message.id > (read.lastReadId ?? 0);
  return counts
    ? upsert(state.readStates, message.channelId, { ...read, mentions: read.mentions + 1 })
    : state.readStates;
}

/**
 * Whether `channel` is a text channel. A newer server may add kinds; until the client
 * knows one, it is hidden, and a channel changed to an unknown kind disappears.
 */
export function isTextChannel(channel: Channel): boolean {
  return (channel.kind as string) === 'text';
}

export function isVoiceChannel(channel: Channel): boolean {
  return (channel.kind as string) === 'voice';
}

/** Whether the server offers voice: voice channels and the voice controls show. */
export function offersVoice(state: ServerState): boolean {
  return state.media.includes('voice');
}

export function withMedia(state: ServerState, media: readonly MediaFeature[]): ServerState {
  return { ...state, media };
}

/** What the server offered at a sign-in: its media, and whether it takes recovery links. */
export function withSignIn(
  state: ServerState,
  offered: { readonly media?: readonly MediaFeature[]; readonly recoveryLinks?: boolean } = {},
): ServerState {
  return {
    ...withMedia(state, offered.media ?? []),
    recoveryLinks: offered.recoveryLinks === true,
  };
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

/** Members typing in `channelId` at `now`, by id. */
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
