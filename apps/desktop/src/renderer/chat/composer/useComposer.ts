// The composer's text and what happens to it: checking, sending, typing frames and the
// countdown near the limit.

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
    }
  };
  const counter = counterText(t, check.length);
  return { text, error, length: check.length, counter, submit, change, keyDown };
}

/** Sends `content`, returning to the present so the new message comes into view. */
function send(chat: ChatModel, content: string): void {
  chat.jumpToPresent();
  chat.outbox.send({ content });
}

/** What is wrong with a message that cannot be sent. */
function problemText(t: Translate, check: Extract<MessageCheck, { ok: false }>): string {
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
