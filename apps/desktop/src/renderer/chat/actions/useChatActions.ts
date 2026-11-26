// The actions part of a channel's chat model: changes to messages, the channel's draft
// with the reply being written, and the composer they hand focus back to.

import type { Message } from '@partycast/protocol';
import { type RefObject, useEffect, useMemo, useRef } from 'react';

import { useServices } from '../../app/services';
import type { ServerConnection } from '../../store/server-connection';
import type { ReplyTarget } from '../drafts';
import { focusMessage } from '../focus';
import { liveEvent } from '../live';
import { type DraftModel, useDraft } from '../useDraft';
import { type MessageActions, useMessageActions } from './useMessageActions';

export interface ReplyModel {
  readonly target: ReplyTarget | undefined;
  start(message: Message): void;
  cancel(): void;
  setPing(ping: boolean): void;
}

export interface ChatActions {
  readonly actions: MessageActions;
  /** The channel's draft, which holds the reply being written too. */
  readonly draft: DraftModel;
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
  const draft = useDraft(connection.server.origin, channelId);
  const reply = useReply(composer, draft);
  useDeletedReplyTarget(connection, channelId, draft);
  return { actions, draft, reply, composer };
}

function useReply(composer: RefObject<HTMLTextAreaElement | null>, draft: DraftModel): ReplyModel {
  const { update } = draft;
  const target = draft.current.reply;
  return useMemo(
    () => ({
      target,
      start: (message) => {
        const reply = { messageId: message.id, authorId: message.authorId, ping: true };
        update((now) => ({ ...now, reply }));
        composer.current?.focus();
      },
      cancel: () => update((now) => ({ ...now, reply: undefined })),
      setPing: (ping) =>
        update((now) => (now.reply ? { ...now, reply: { ...now.reply, ping } } : now)),
    }),
    [target, update, composer],
  );
}

/** Flags the reply being written once its message is deleted: it is sent without it. */
function useDeletedReplyTarget(connection: ServerConnection, channelId: number, draft: DraftModel) {
  const { update } = draft;
  useEffect(
    () =>
      connection.onFrame((frame) => {
        const event = liveEvent(frame, channelId);
        if (event?.kind === 'deleted') {
          update((now) =>
            now.reply?.messageId === event.id
              ? { ...now, reply: { ...now.reply, deleted: true } }
              : now,
          );
        }
      }),
    [connection, channelId, update],
  );
}
