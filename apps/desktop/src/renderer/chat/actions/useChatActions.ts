// The actions part of a channel's chat model: changes to messages, the reply being
// written, and the composer they hand focus back to.

import type { Message } from '@partycast/protocol';
import { type RefObject, useMemo, useRef, useState } from 'react';

import { useServices } from '../../app/services';
import type { ServerConnection } from '../../store/server-connection';
import { focusMessage } from '../focus';
import { type MessageActions, useMessageActions } from './useMessageActions';

/** The message a reply answers, and whether the reply mentions its author. */
export interface ReplyTarget {
  readonly messageId: number;
  readonly authorId: number | undefined;
  /** Sent as `mentionReplied: true`; on by default. */
  readonly ping: boolean;
}

export interface ReplyModel {
  readonly target: ReplyTarget | undefined;
  start(message: Message): void;
  cancel(): void;
  setPing(ping: boolean): void;
}

export interface ChatActions {
  readonly actions: MessageActions;
  readonly reply: ReplyModel;
  readonly composer: RefObject<HTMLTextAreaElement | null>;
}

export function useChatActions(connection: ServerConnection, channelId: number): ChatActions {
  const { clock } = useServices();
  const composer = useRef<HTMLTextAreaElement>(null);
  const source = useMemo(
    () => ({
      connection,
      channelId,
      clock,
      focus: { composer: () => composer.current?.focus(), message: focusMessage },
    }),
    [connection, channelId, clock],
  );
  const actions = useMessageActions(source);
  const reply = useReply(composer);
  return { actions, reply, composer };
}

function useReply(composer: RefObject<HTMLTextAreaElement | null>): ReplyModel {
  const [target, setTarget] = useState<ReplyTarget>();
  return useMemo(
    () => ({
      target,
      start: (message) => {
        setTarget({ messageId: message.id, authorId: message.authorId, ping: true });
        composer.current?.focus();
      },
      cancel: () => setTarget(undefined),
      setPing: (ping) => setTarget((now) => (now ? { ...now, ping } : now)),
    }),
    [target, composer],
  );
}
