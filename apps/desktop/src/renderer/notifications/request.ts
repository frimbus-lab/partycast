// What a notification says about a message: the channel and author, and the text as one
// plain line with spoilers hidden and mentions as names, cut to the length the main
// process accepts. The main process adds the server's name from its own registry.

import type { Message } from '@partycast/protocol';

import {
  MAX_BODY_LENGTH,
  MAX_NAME_LENGTH,
  type NotificationRequest,
} from '../../shared/notifications';
import { authorName } from '../chat/names';
import type { Translate } from '../i18n/types';
import { plainText } from '../markdown/plain';
import type { ServerState } from '../store/server-state';

export interface RequestSource {
  readonly origin: string;
  readonly state: ServerState;
  readonly t: Translate;
}

export function notificationRequest(
  source: RequestSource,
  message: Message,
  mention: boolean,
): NotificationRequest {
  const { state, t } = source;
  const channel =
    state.channels.find((candidate) => candidate.id === message.channelId)?.name ?? '';
  const names = { mention: (id: number) => authorName(t, state, id) };
  return {
    origin: source.origin,
    channelId: message.channelId,
    messageId: message.id,
    channel: cut(channel, MAX_NAME_LENGTH),
    author: cut(authorName(t, state, message.authorId), MAX_NAME_LENGTH),
    body: cut(plainText(message.content, names, message.mentions), MAX_BODY_LENGTH),
    mention,
  };
}

/** `text` in at most `max` UTF-16 units, ending in an ellipsis when cut. */
export function cut(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const characters = [...text.slice(0, max - 1)];
  // A surrogate pair split at the end would be half a character.
  const last = characters.at(-1) ?? '';
  const whole =
    last.length === 1 && last >= '\ud800' && last <= '\udbff'
      ? characters.slice(0, -1)
      : characters;
  return `${whole.join('')}…`;
}
