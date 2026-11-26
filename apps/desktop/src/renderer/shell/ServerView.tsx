// One server: its channels beside the main area, and its members.

import type { Channel } from '@partycast/protocol';
import { useState } from 'react';

import { ChannelView } from '../chat/ChannelView';
import { ChatBoundary } from '../chat/ChatBoundary';
import { useI18n } from '../i18n/context';
import { PreferencesMenu } from '../preferences/PreferencesMenu';
import { useServerState } from '../store/hooks';
import type { ServerConnection } from '../store/server-connection';
import { presenceOf, type ServerState } from '../store/server-state';
import { Avatar } from './Avatar';
import { ChannelList } from './ChannelList';
import { MemberList, roleLabel } from './MemberList';
import { StatusBadge } from './StatusBadge';

export function ServerView({ connection }: { connection: ServerConnection }) {
  const { t } = useI18n();
  const state = useServerState(connection);
  const [chosen, setChosen] = useState<number>();
  const channel = state.channels.find((c) => c.id === chosen) ?? state.channels[0];
  return (
    <div className="server">
      <div className="sidebar">
        <header className="sidebar__header">
          <h1 className="sidebar__title" tabIndex={-1}>
            {connection.server.name}
          </h1>
          <StatusBadge state={state} retry={() => connection.retry()} />
        </header>
        <nav className="sidebar__nav" aria-labelledby="channels-title">
          <h2 id="channels-title" className="section-title">
            {t('shell.channels')}
          </h2>
          <ChannelList state={state} selected={channel?.id} select={setChosen} />
        </nav>
        <Me state={state} />
      </div>
      <MainArea connection={connection} state={state} {...(channel ? { channel } : {})} />
      <MemberList state={state} />
    </div>
  );
}

/** The chosen channel's chat, or a prompt to choose one. */
function MainArea(props: { connection: ServerConnection; state: ServerState; channel?: Channel }) {
  const { t } = useI18n();
  const { connection, state, channel } = props;
  if (!channel) {
    return (
      <main id="content" className="main" tabIndex={-1}>
        <p className="main__empty">{t('shell.noChannelPlaceholder')}</p>
      </main>
    );
  }
  return (
    <ChatBoundary key={channel.id} name={channel.name}>
      <ChannelView source={{ connection, state, channel }} />
    </ChatBoundary>
  );
}

function Me({ state }: { state: ServerState }) {
  const { t } = useI18n();
  return (
    <footer className="me">
      {state.me ? (
        <p className="me__card">
          <Avatar name={state.me.nickname} presence={presenceOf(state, state.me.id)} />
          <span className="me__name">{state.me.nickname}</span>
          <span className="me__role">{roleLabel(t, state.me.role)}</span>
        </p>
      ) : null}
      <PreferencesMenu />
    </footer>
  );
}
