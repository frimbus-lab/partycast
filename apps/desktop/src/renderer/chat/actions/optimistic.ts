// Changes the member made to messages that the server has not reflected yet, laid over the
// timeline so they show at once. Pure: `pending-changes.ts` feeds it the requests' answers,
// and the channel's chat (`channel-chat.ts`) the realtime events.
//
// - A change shows from the moment it starts.
// - A refused change is dropped, so the message is shown as the server has it again.
// - An accepted change stays until a realtime event shows it applied: the answer and the
//   event come over different connections, in either order, so dropping it on the answer
//   alone could briefly show the message as it was. A deletion goes when `messageDeleted`
//   arrives; any other change goes when an event carries the message with it applied, or
//   after a grace period (another device may have changed the message again meanwhile).

import type { Message } from '@partycast/protocol';

import type { LiveEvent } from '../live';

export type Change =
  | { readonly kind: 'edit'; readonly content: string }
  | { readonly kind: 'delete' }
  /** Adds or removes the member's own reaction. */
  | { readonly kind: 'react'; readonly emoji: string; readonly add: boolean };

export interface PendingChange {
  /** Local only: tells two changes to one message apart. */
  readonly key: number;
  readonly messageId: number;
  readonly change: Change;
  /** The server accepted it. */
  readonly confirmed: boolean;
}

export type Overlay = readonly PendingChange[];

export const emptyOverlay: Overlay = [];

/** Whom changes are made by, and when, for what an applied change shows. */
export interface OverlayContext {
  readonly me: number | undefined;
  /** Unix seconds, shown as an optimistic edit's time. */
  readonly now: number;
}

export function started(overlay: Overlay, key: number, messageId: number, change: Change): Overlay {
  return [...overlay, { key, messageId, change, confirmed: false }];
}

export function confirmed(overlay: Overlay, key: number): Overlay {
  return overlay.map((pending) =>
    pending.key === key ? { ...pending, confirmed: true } : pending,
  );
}

/** A refused change, or an accepted one whose grace period ended: no longer shown. */
export function dropped(overlay: Overlay, key: number): Overlay {
  const next = overlay.filter((pending) => pending.key !== key);
  return next.length === overlay.length ? overlay : next;
}

/** A realtime event: accepted changes it shows applied are no longer needed. */
export function observed(overlay: Overlay, event: LiveEvent, me: number | undefined): Overlay {
  if (event.kind === 'removed') {
    return overlay;
  }
  const next = overlay.filter((pending) => {
    if (event.kind === 'deleted') {
      return pending.messageId !== event.id;
    }
    const settled = pending.confirmed && pending.messageId === event.message.id;
    return !(settled && shows(event.message, pending.change, me));
  });
  return next.length === overlay.length ? overlay : next;
}

/** Whether `message`, as the server sent it, already has `change` applied. */
export function shows(message: Message, change: Change, me: number | undefined): boolean {
  switch (change.kind) {
    case 'edit':
      return message.content === change.content;
    case 'react':
      return me !== undefined && reacted(message, change.emoji, me) === change.add;
    default:
      return false;
  }
}

/** Whether `me` has reacted to `message` with `emoji`. */
export function reacted(message: Pick<Message, 'reactions'>, emoji: string, me: number): boolean {
  return message.reactions.some((r) => r.emoji === emoji && r.memberIds.includes(me));
}

/** `messages` with every pending change applied, in the order they were made. */
export function applyOverlay(
  messages: readonly Message[],
  overlay: Overlay,
  context: OverlayContext,
): readonly Message[] {
  if (overlay.length === 0) {
    return messages;
  }
  const changes = Map.groupBy(overlay, (pending) => pending.messageId);
  const result: Message[] = [];
  for (const message of messages) {
    const applied = (changes.get(message.id) ?? []).reduce<Message | undefined>(
      (current, pending) => (current ? applyChange(current, pending.change, context) : current),
      message,
    );
    if (applied) {
      result.push(applied);
    }
  }
  return result;
}

/** One change applied to a message; `undefined` once deleted. */
function applyChange(
  message: Message,
  change: Change,
  context: OverlayContext,
): Message | undefined {
  switch (change.kind) {
    case 'edit':
      return { ...message, content: change.content, editedAt: context.now };
    case 'react':
      return context.me === undefined ? message : withReaction(message, change, context.me);
    default:
      return undefined;
  }
}

/**
 * `message` with the member's reaction added or removed: a new emoji goes last, and an
 * emoji nobody reacted with any more disappears.
 */
function withReaction(
  message: Message,
  { emoji, add }: { emoji: string; add: boolean },
  me: number,
): Message {
  if (reacted(message, emoji, me) === add) {
    return message;
  }
  const others = message.reactions.find((reaction) => reaction.emoji === emoji)?.memberIds ?? [];
  const memberIds = add ? [...others, me] : others.filter((id) => id !== me);
  const rest = message.reactions.filter((reaction) => reaction.emoji !== emoji);
  const index = message.reactions.findIndex((reaction) => reaction.emoji === emoji);
  const reactions =
    memberIds.length === 0
      ? rest
      : rest.toSpliced(index === -1 ? rest.length : index, 0, { emoji, memberIds });
  return { ...message, reactions };
}
