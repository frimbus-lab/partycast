// The composer's text and what happens to it: checking, sending, typing frames and the
// countdown near the limit.

import type { SendMessage } from '@partycast/protocol';
import { type FormEvent, type KeyboardEvent, useState } from 'react';

import { useI18n } from '../../i18n/context';
import type { Translate } from '../../i18n/types';
import { type ChatModel, useChatModel } from '../useChat';
import { COUNTER_FROM, checkMessage, MAX_MESSAGE_LENGTH, type MessageCheck } from './message-rules';

export function useComposer() {
  const { t } = useI18n();
  const chat = useChatModel();
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const check = checkMessage(text);
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    setError(check.ok ? undefined : problemText(t, check));
    if (check.ok) {
      send(chat, text);
      setText('');
    }
  };
  const change = (value: string) => {
    setText(value);
    setError(undefined);
    if (value.trim() !== '') {
      chat.connection.typing(chat.channel.id);
    }
  };
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      submit(event);
    } else if (handledKey(chat, event, text)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const counter = counterText(t, check.length);
  return { text, error, length: check.length, counter, submit, change, keyDown };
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
 * Sends `content`, as a reply if one is being written, returning to the present so the
 * new message comes into view.
 */
function send(chat: ChatModel, content: string): void {
  const target = chat.reply.target;
  const body: SendMessage = { content };
  if (target) {
    body.replyTo = target.messageId;
    if (target.ping && canPing(chat, target.authorId)) {
      body.mentionReplied = true;
    }
    chat.reply.cancel();
  }
  chat.jumpToPresent();
  chat.outbox.send(body);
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
