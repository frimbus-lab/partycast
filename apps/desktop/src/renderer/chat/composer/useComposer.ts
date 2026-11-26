// The composer's text and what happens to it: checking, sending, typing frames and the
// countdown near the limit. An empty or blank composer sends nothing, silently.

import type { SendMessage } from '@partycast/protocol';
import { type FormEvent, type KeyboardEvent, useState } from 'react';

import { useI18n } from '../../i18n/context';
import { failureMessage } from '../../i18n/failures';
import type { Translate } from '../../i18n/types';
import { type Draft, emptyDraft } from '../drafts';
import { toWire } from '../mentions/mention-text';
import { type MentionModel, useMentions } from '../mentions/useMentions';
import { type ChatModel, useChatModel } from '../useChat';
import { COUNTER_FROM, checkMessage, MAX_MESSAGE_LENGTH, type MessageCheck } from './message-rules';

export function useComposer() {
  const { t } = useI18n();
  const chat = useChatModel();
  const { current } = chat.draft;
  const [error, setError] = useState<string>();
  const mentions = useComposerMentions(chat, () => setError(undefined));
  const content = toWire(current.text, current.mentions);
  const check = checkMessage(content);
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    setError(submitted(chat, content, check, t));
  };
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) =>
    composerKey(event, { chat, mentions, submit });
  return {
    text: current.text,
    error: error ?? refusedText(t, current),
    length: check.length,
    counter: counterText(t, check.length),
    blank: isBlank(check),
    submit,
    keyDown,
    mentions,
  };
}

/** A key in the composer: the suggestions first, then Escape and Up, then Enter sends. */
function composerKey(
  event: KeyboardEvent<HTMLTextAreaElement>,
  on: { chat: ChatModel; mentions: MentionModel; submit: (event: FormEvent) => void },
): void {
  if (on.mentions.keyDown(event) || handledKey(on.chat, event, on.chat.draft.current.text)) {
    event.preventDefault();
    event.stopPropagation();
  } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
    on.submit(event);
  }
}

/**
 * Sends valid content, or says why it cannot be sent. Sending nothing is not a mistake
 * to explain: like Discord, a blank composer does nothing.
 */
function submitted(
  chat: ChatModel,
  content: string,
  check: MessageCheck,
  t: Translate,
): string | undefined {
  if (check.ok) {
    send(chat, content);
  }
  return check.ok || isBlank(check) ? undefined : problemText(t, check);
}

function isBlank(check: MessageCheck): boolean {
  return !check.ok && check.problem === 'blank';
}

/** Why the server refused the draft when it was last sent, if it did. */
function refusedText(t: Translate, draft: Draft): string | undefined {
  return draft.failure && t('chat.notSent', { reason: failureMessage(t, draft.failure) });
}

/** Mentions in the draft; any edit clears the reason a send was refused. */
function useComposerMentions(chat: ChatModel, edited: () => void) {
  const { current, update } = chat.draft;
  return useMentions({
    value: current,
    change: (value) => {
      update((draft) => ({ ...draft, ...value, failure: undefined }));
      edited();
      if (value.text.trim() !== '') {
        chat.connection.typing(chat.channel.id);
      }
    },
    field: chat.composer,
  });
}

/**
 * Escape cancels the reply being written; Up in an empty composer edits the member's last
 * message. Returns whether the key did something.
 */
function handledKey(chat: ChatModel, event: KeyboardEvent, text: string): boolean {
  if (event.key === 'Escape' && chat.reply.target) {
    chat.reply.cancel();
    return true;
  }
  const plain = !(event.shiftKey || event.altKey || event.ctrlKey || event.metaKey);
  if (event.key !== 'ArrowUp' || !plain || text !== '') {
    return false;
  }
  const last = lastOwnMessage(chat);
  if (last !== undefined) {
    chat.actions.startEdit(last, 'composer');
  }
  return last !== undefined;
}

/** The newest loaded message the member wrote, if any. */
function lastOwnMessage(chat: ChatModel): number | undefined {
  const me = chat.state.me?.id;
  const row = chat.rows.findLast((row) => row.kind === 'message' && row.message.authorId === me);
  return row?.kind === 'message' && me !== undefined ? row.message.id : undefined;
}

/**
 * Sends `content`, as a reply if one is being written to a message that still exists,
 * and empties the draft, returning to the present so the new message comes into view. A
 * message the server refuses as invalid comes back to the draft with the reason. Focus
 * returns to the composer, as the Send button it may have been on is now disabled.
 */
function send(chat: ChatModel, content: string): void {
  const sent = chat.draft.current;
  const target = sent.reply?.deleted ? undefined : sent.reply;
  const body: SendMessage = { content };
  if (target) {
    body.replyTo = target.messageId;
    if (target.ping && canPing(chat, target.authorId)) {
      body.mentionReplied = true;
    }
  }
  chat.draft.update(() => emptyDraft);
  chat.composer.current?.focus();
  chat.jumpToPresent();
  chat.outbox.send(body, (failure) => chat.draft.restore({ ...sent, failure }));
}

/** A reply can mention its author while they are a member other than the sender. */
export function canPing(chat: Pick<ChatModel, 'state'>, authorId: number | undefined): boolean {
  return (
    authorId !== undefined && authorId !== chat.state.me?.id && chat.state.members.has(authorId)
  );
}

/** What is wrong with a message that cannot be sent. */
export function problemText(t: Translate, check: Extract<MessageCheck, { ok: false }>): string {
  switch (check.problem) {
    case 'tooLong':
      return t('chat.charactersOver', { count: check.length - MAX_MESSAGE_LENGTH });
    case 'control':
      return t('chat.controlCharacters');
    default:
      return t('chat.blank');
  }
}

/** The countdown, shown only near the limit. */
function counterText(t: Translate, length: number): string | undefined {
  if (length <= COUNTER_FROM) {
    return undefined;
  }
  const left = MAX_MESSAGE_LENGTH - length;
  return left >= 0
    ? t('chat.charactersLeft', { count: left })
    : t('chat.charactersOver', { count: -left });
}
