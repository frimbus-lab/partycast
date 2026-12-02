// What a screen reader hears of messages arriving in the open channel, as an earlier
// prototype's `role="log"` timeline gave: "Author: text", or "Author mentioned you:
// text". Arrivals are spoken in batches, so a burst is one announcement, and a batch of
// more than `MAX_SPOKEN` is summed up by count and authors instead of read out
// (`arrival-queue.ts` gathers them).

import type { Message } from '@partycast/protocol';

import type { Translate } from '../i18n/types';
import { HIDDEN_SPOILER, plainText } from '../markdown/plain';
import { cut } from '../notifications/request';
import type { ServerState } from '../store/server-state';
import { authorName } from './names';

/** Messages a batch reads out; a larger batch is summed up. */
export const MAX_SPOKEN = 3;
/** How much of a message's text is read, in UTF-16 units. */
export const MAX_SPOKEN_LENGTH = 140;
/** Authors a summary names; beyond them it gives only the count. */
const MAX_SUMMARY_NAMES = 3;

export interface Arrival {
  /** The message's id, so an edit or deletion before it is spoken reaches it. */
  readonly id: number;
  readonly author: string;
  /** The text as one plain line, cut short, spoilers kept hidden. */
  readonly text: string;
  readonly mentionsMe: boolean;
}

/** `message` as it will be spoken, with names as `state` has them now. */
export function arrivalOf(t: Translate, state: ServerState, message: Message): Arrival {
  const names = { mention: (id: number) => authorName(t, state, id) };
  const text = plainText(message.content, names, message.mentions).replaceAll(
    HIDDEN_SPOILER,
    t('chat.announceSpoiler'),
  );
  const me = state.me?.id;
  const files = message.attachments?.length ?? 0;
  const spoken = files > 0 ? [text, t('attachments.inMessage', { count: files })] : [text];
  return {
    id: message.id,
    author: authorName(t, state, message.authorId),
    text: cut(spoken.filter(Boolean).join(' '), MAX_SPOKEN_LENGTH),
    mentionsMe: me !== undefined && message.mentions.includes(me),
  };
}

/** The lines one batch is announced with, in order. */
export function announcement(t: Translate, locale: string, batch: readonly Arrival[]): string[] {
  if (batch.length <= MAX_SPOKEN) {
    return batch.map(({ author: name, text, mentionsMe }) =>
      t(mentionsMe ? 'chat.announceMention' : 'chat.announceMessage', { name, text }),
    );
  }
  const list = (names: readonly string[]) =>
    new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);
  const authors = [...new Set(batch.map(({ author }) => author))];
  const count = batch.length;
  const lines = [
    authors.length > MAX_SUMMARY_NAMES
      ? t('chat.announceManyPeople', { count })
      : t('chat.announceMany', { count, names: list(authors) }),
  ];
  const mentioners = [...new Set(batch.filter((a) => a.mentionsMe).map((a) => a.author))];
  if (mentioners.length > 0) {
    lines.push(t('chat.announceMentioned', { count: mentioners.length, names: list(mentioners) }));
  }
  return lines;
}
