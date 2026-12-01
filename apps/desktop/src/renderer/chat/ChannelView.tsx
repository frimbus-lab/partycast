// A text channel: its messages, the composer and who is typing. Keyed by channel, so each
// channel starts fresh: its own history, outbox and unread divider.

import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { type Formatting, FormattingContext } from '../markdown/formatting';
import { ConnectionBanner } from '../network/ConnectionBanner';
import { MembersToggle } from '../shell/MembersToggle';
import type { ServerState } from '../store/server-state';
import { HashIcon } from '../ui/icons';
import { Skeleton } from '../ui/placeholders';
import { useKeyDown } from '../ui/useKeyDown';
import { markRead } from './api';
import { useFileDrop } from './attachments/useFileDrop';
import { useUploads } from './attachments/useUploads';
import { ChatAnnouncer } from './ChatAnnouncer';
import { Composer } from './composer/Composer';
import { MessageList } from './MessageList';
import { TypingIndicator } from './TypingIndicator';
import { ChatContext, type ChatModel, type ChatSource, useChat } from './useChat';

export function ChannelView({ source }: { source: ChatSource }) {
  const chat = useChat(source);
  usePendingJump(chat);
  const main = useCatchUpKey(chat);
  const formatting = useMessageFormatting(source.state);
  const drop = useFileDrop(useUploads(source.connection, source.channel.id));
  return (
    <ChatContext value={chat}>
      <FormattingContext value={formatting}>
        <main ref={main} id="content" className="main chat" tabIndex={-1} {...drop.handlers}>
          {drop.over ? <DropHint /> : null}
          <header className="main__header">
            <h2 className="main__title">
              <HashIcon />
              {source.channel.name}
            </h2>
            <MembersToggle />
          </header>
          <ChannelBody chat={chat} />
          <footer className="chat__footer">
            <Composer />
            <TypingIndicator />
          </footer>
          <ChatAnnouncer />
        </main>
      </FormattingContext>
    </ChatContext>
  );
}

/** The messages, or the empty channel's welcome, under the connection banner. */
function ChannelBody({ chat }: { chat: ChatModel }) {
  const { history, rows, channel, connection } = chat;
  // No messages, pending ones or placeholders of deleted ones.
  const empty = history.load.kind !== 'failed' && rows.length === 0;
  return (
    <div className="connection-host">
      <ConnectionBanner connection={connection} />
      {empty ? (
        <EmptyChannel loading={history.load.kind === 'loading'} name={channel.name} />
      ) : (
        <MessageList />
      )}
    </div>
  );
}

/** Escape anywhere in the channel that nothing inside it took catches up (`catchUp`). */
function useCatchUpKey(chat: ChatModel) {
  const main = useRef<HTMLElement>(null);
  useKeyDown(main, (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      catchUp(chat);
    }
  });
  return main;
}

/** Escape in a channel: marks it read to its newest message and jumps to the present. */
function catchUp(chat: ChatModel): void {
  const newest = chat.channel.lastMessageId;
  const lastRead = chat.state.readStates.get(chat.channel.id)?.lastReadId ?? 0;
  if (newest !== undefined && newest > lastRead) {
    markRead(chat.connection.rest, chat.channel.id, newest).catch((error: unknown) => {
      console.error('Could not mark the channel read', error);
    });
  }
  chat.jumpToPresent();
}

/**
 * Brings a message into view once the channel has loaded, when one was opened from
 * outside it: a clicked notification, for example.
 */
function usePendingJump(chat: ChatModel) {
  const { navigation } = useServices();
  const place = useMemo(
    () => ({ origin: chat.connection.server.origin, channelId: chat.channel.id }),
    [chat.connection, chat.channel.id],
  );
  const waiting = useSyncExternalStore(navigation.subscribe, () => navigation.hasJump(place));
  const ready = chat.history.load.kind === 'ready';
  const { jumpToMessage } = chat;
  useEffect(() => {
    const messageId = waiting && ready ? navigation.takeJump(place) : undefined;
    if (messageId !== undefined) {
      jumpToMessage(messageId);
    }
  }, [waiting, ready, navigation, place, jumpToMessage]);
}

/** Where dropped files go, over the channel while they are dragged. */
function DropHint() {
  const { t } = useI18n();
  return (
    <div className="chat__drop" aria-hidden="true">
      <p className="chat__drop-label">{t('attachments.dropHere')}</p>
    </div>
  );
}

/** A channel still loading, or one without messages yet. */
function EmptyChannel({ loading, name }: { loading: boolean; name: string }) {
  const { t } = useI18n();
  if (loading) {
    return (
      <div className="chat__placeholder">
        <Skeleton kind="message" label={t('chat.loading')} />
      </div>
    );
  }
  return (
    <div className="chat__placeholder chat__placeholder--empty">
      <p className="chat__empty-title">{t('chat.emptyTitle', { name })}</p>
      <p>{t('chat.emptyBody')}</p>
    </div>
  );
}

/** Names, "me" and links for message text, from the store and the bridge. */
function useMessageFormatting(state: ServerState): Formatting {
  const { bridge, clock } = useServices();
  return useMemo(
    () => ({
      nickname: (memberId) => state.members.get(memberId)?.nickname,
      isMe: (memberId) => memberId === state.me?.id,
      openLink: (url) => {
        bridge.app.openExternal(url).catch((error: unknown) => {
          console.error('Could not open a link', error);
        });
      },
      now: () => clock.now(),
    }),
    [state.members, state.me, bridge, clock],
  );
}
