// One server: its channels beside the main area, and its members.

import type { Channel } from '@partycast/protocol';
import { useState } from 'react';

import { useI18n } from '../i18n/context';
import { PreferencesMenu } from '../preferences/PreferencesMenu';
import { useServerState } from '../store/hooks';
import type { ServerConnection } from '../store/server-connection';
import type { ServerState } from '../store/server-state';
import { ChannelList } from './ChannelList';
import { initials } from './initials';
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
      <MainArea channel={channel} />
      <MemberList state={state} />
    </div>
  );
}

/** Where the chat views go; for now, the chosen channel's name. */
function MainArea({ channel }: { channel: Channel | undefined }) {
  const { t } = useI18n();
  return (
    <main id="content" className="main" tabIndex={-1}>
      {channel ? (
        <>
          <h2 className="main__title">
            <span aria-hidden="true">#</span>
            {channel.name}
          </h2>
          <p className="main__empty">{t('shell.channelPlaceholder', { name: channel.name })}</p>
        </>
      ) : (
        <p className="main__empty">{t('shell.noChannelPlaceholder')}</p>
      )}
    </main>
  );
}

function Me({ state }: { state: ServerState }) {
  const { t } = useI18n();
  return (
    <footer className="me">
      {state.me ? (
        <p className="me__card">
          <span className="chip chip--me" aria-hidden="true">
            {initials(state.me.nickname)}
          </span>
          <span className="me__name">{state.me.nickname}</span>
          <span className="me__role">{roleLabel(t, state.me.role)}</span>
        </p>
      ) : null}
      <PreferencesMenu />
    </footer>
  );
}
