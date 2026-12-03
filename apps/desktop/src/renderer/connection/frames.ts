// Decodes realtime frames. Both sides ignore frame types they do not know
// (docs/spec/realtime.md §1), so a newer server's frames are dropped, never fatal.

import type { ClientFrame, ServerFrame } from '@partycast/protocol';

type FrameType = ServerFrame['type'];

/**
 * Every frame type this client handles; the `Record` stops compiling when one is added.
 * An `inbox` frame only tells the main process to read the inbox (`device-signals.ts`).
 * `recoveryUpdated` comes with the recovery phrase, which this client does not do yet, so
 * it is dropped like any frame it does not know.
 */
const FRAME_TYPES: Readonly<Record<Exclude<FrameType, 'recoveryUpdated'>, true>> = {
  ready: true,
  messageCreated: true,
  messageUpdated: true,
  messageDeleted: true,
  channelCreated: true,
  channelUpdated: true,
  channelDeleted: true,
  memberJoined: true,
  memberUpdated: true,
  memberRemoved: true,
  serverUpdated: true,
  presence: true,
  typing: true,
  readStateUpdated: true,
  pong: true,
  voiceJoined: true,
  voiceUpdated: true,
  voiceLeft: true,
  devicesUpdated: true,
  inbox: true,
};

/** Frames that are not events, so carry no `seq`. */
const UNNUMBERED: ReadonlySet<string> = new Set<FrameType>(['ready', 'pong']);

/** A frame the server sent, or `undefined` for anything this client does not know. */
export function decodeFrame(text: string): ServerFrame | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const { type, seq } = value as { type?: unknown; seq?: unknown };
  if (typeof type !== 'string' || !Object.hasOwn(FRAME_TYPES, type)) {
    return undefined;
  }
  if (!UNNUMBERED.has(type) && !Number.isSafeInteger(seq)) {
    return undefined;
  }
  if (type === 'pong' && !Number.isSafeInteger((value as { nonce?: unknown }).nonce)) {
    return undefined;
  }
  return value as ServerFrame;
}

export function encodeFrame(frame: ClientFrame): string {
  return JSON.stringify(frame);
}

/** Events are every frame except `ready` and `pong`; each carries `seq`. */
export type ServerEvent = Exclude<ServerFrame, { type: 'ready' | 'pong' }>;

/** What the realtime client hands on: `ready` and events, never its own `pong`s. */
export type DeliveredFrame = Exclude<ServerFrame, { type: 'pong' }>;
