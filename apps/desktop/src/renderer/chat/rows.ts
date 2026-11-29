// What the message list shows, row by row: day dividers, the unread divider, messages
// grouped by author, and a placeholder where a message was deleted. A message starts a
// group unless the one before it, with no divider or placeholder between, is by the same
// author and at most seven minutes older; a reply always starts one, since its preview
// needs the room.

import type { Message } from '@partycast/protocol';

import type { DeletedMessage } from './deleted';
import type { PendingMessage } from './outbox';

/** Messages this close to the previous one by the same author join its group. */
export const GROUP_WINDOW_SECONDS = 7 * 60;

export type Row =
  | { readonly kind: 'day'; readonly key: string; readonly unix: number }
  | { readonly kind: 'unread'; readonly key: 'unread' }
  | {
      readonly kind: 'message';
      readonly key: string;
      readonly message: Message;
      /** The first message of its group, which shows the author and time. */
      readonly head: boolean;
    }
  | { readonly kind: 'deleted'; readonly key: string; readonly unix: number }
  | {
      readonly kind: 'pending';
      readonly key: string;
      readonly pending: PendingMessage;
      readonly head: boolean;
    };

export interface RowOptions {
  /** The member's read position when the channel opened; newer messages by others are new. */
  readonly unreadAfter: number | undefined;
  readonly me: number | undefined;
  /** Whether messages older than the first loaded one exist. */
  readonly hasOlder: boolean;
  /** Whether messages newer than the last loaded one exist. */
  readonly hasNewer?: boolean;
  /** Messages deleted while loaded, ascending by id; those among the loaded ones show. */
  readonly deleted?: readonly DeletedMessage[];
  /** The read position the loaded messages begin right after, if they do (`fromAfter`). */
  readonly startsAfter?: number | undefined;
  /** The calendar day of a Unix time, in the reader's time zone, as a comparable key. */
  readonly dayOf: (unix: number) => string;
}

interface Entry {
  readonly authorId?: number | undefined;
  readonly createdAt: number;
  readonly replyTo?: number | undefined;
}

export function buildRows(
  messages: readonly Message[],
  outbox: readonly PendingMessage[],
  options: RowOptions,
): Row[] {
  const rows: Row[] = [];
  let previous: Entry | undefined;
  const unreadIndex = firstUnread(messages, options);
  const push = (entry: Entry, divider: boolean, row: (head: boolean) => Row) => {
    const day = options.dayOf(entry.createdAt);
    const newDay = previous === undefined || options.dayOf(previous.createdAt) !== day;
    if (newDay) {
      rows.push({ kind: 'day', key: `day-${day}`, unix: entry.createdAt });
    }
    if (divider) {
      rows.push({ kind: 'unread', key: 'unread' });
    }
    rows.push(row(newDay || divider || startsGroup(previous, entry)));
    previous = entry;
  };
  for (const item of inOrder(messages, shownDeleted(messages, options))) {
    if ('index' in item) {
      const { message, index } = item;
      push(message, index === unreadIndex, (head) => messageRow(message, head));
    } else {
      push(item, false, () => ({
        kind: 'deleted',
        key: `deleted-${item.id}`,
        unix: item.createdAt,
      }));
    }
  }
  for (const pending of outbox) {
    const entry = { authorId: options.me, createdAt: pending.createdAt };
    push(entry, false, (head) => ({ kind: 'pending', key: pending.localId, pending, head }));
  }
  return rows;
}

function messageRow(message: Message, head: boolean): Row {
  return { kind: 'message', key: `message-${message.id}`, message, head };
}

/** Loaded messages with their index, and deleted ones, merged in order of id. */
function inOrder(
  messages: readonly Message[],
  deleted: readonly DeletedMessage[],
): (DeletedMessage | { readonly message: Message; readonly index: number })[] {
  const items: (DeletedMessage | { message: Message; index: number })[] = [];
  let next = 0;
  messages.forEach((message, index) => {
    for (; next < deleted.length && (deleted[next] as DeletedMessage).id < message.id; next += 1) {
      items.push(deleted[next] as DeletedMessage);
    }
    items.push({ message, index });
  });
  return [...items, ...deleted.slice(next)];
}

/**
 * The deleted messages that stood among the loaded ones: within the loaded stretch, or
 * beyond an end that is the channel's own. One shown again, its deletion refused, is not.
 */
function shownDeleted(
  messages: readonly Message[],
  { deleted = [], hasOlder, hasNewer = false }: RowOptions,
): readonly DeletedMessage[] {
  const first = messages[0]?.id ?? Number.POSITIVE_INFINITY;
  const last = messages.at(-1)?.id ?? Number.NEGATIVE_INFINITY;
  const loaded = new Set(messages.map(({ id }) => id));
  return deleted.filter(
    ({ id }) => !loaded.has(id) && (!hasOlder || id > first) && (!hasNewer || id < last),
  );
}

type UnreadOptions = Pick<RowOptions, 'unreadAfter' | 'me' | 'hasOlder' | 'startsAfter'>;

/**
 * The index of the first message after the read position that someone else wrote, if
 * its place is known: the message before it is loaded too, nothing older exists, or the
 * loaded messages begin right after the read position.
 */
export function firstUnread(
  messages: readonly Message[],
  { unreadAfter, me, hasOlder, startsAfter }: UnreadOptions,
): number | undefined {
  if (unreadAfter === undefined) {
    return undefined;
  }
  const index = messages.findIndex(
    (message) => message.id > unreadAfter && message.authorId !== me,
  );
  const known = index > 0 || !hasOlder || startsAfter === unreadAfter;
  return index === -1 || !known ? undefined : index;
}

function startsGroup(previous: Entry | undefined, entry: Entry): boolean {
  return (
    previous === undefined ||
    entry.replyTo !== undefined ||
    entry.authorId === undefined ||
    previous.authorId !== entry.authorId ||
    entry.createdAt - previous.createdAt > GROUP_WINDOW_SECONDS ||
    entry.createdAt < previous.createdAt
  );
}

/** The local calendar day of a Unix time, in `timeZone` (the system's when absent). */
export function calendarDay(timeZone?: string): (unix: number) => string {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return (unix) => format.format(unix * 1000);
}
