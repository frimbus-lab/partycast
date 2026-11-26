// One server: its channels beside the main area, and its members.

import type { Channel } from '@partycast/protocol';
import { useEffect, useSyncExternalStore } from 'react';

import { useServices } from '../app/services';
import { ChannelView } from '../chat/ChannelView';
import { ChatBoundary } from '../chat/ChatBoundary';
import { useI18n } from '../i18n/context';
import { PreferencesMenu } from '../preferences/PreferencesMenu';
import { useServerState } from '../store/hooks';
import type { ServerConnection } from '../store/server-connection';
import { presenceOf, type ServerState } from '../store/server-state';
import type { MenuPlacement } from '../ui/Menu';
import { Avatar } from './Avatar';
import { ChannelList } from './ChannelList';
import { MemberList, roleLabel } from './MemberList';
import { ServerMenuButton, useChannelMenu } from './ShellMenus';
import { StatusBadge } from './StatusBadge';

export function ServerView({ connection }: { connection: ServerConnection }) {
  const state = useServerState(connection);
  const { chosen, select } = useChosenChannel(connection.server.origin);
  const channel = state.channels.find((c) => c.id === chosen) ?? state.channels[0];
  useViewing(connection.server.origin, channel?.id);
  return (
    <div className="server">
      <Sidebar server={{ connection, state }} selected={channel?.id} select={select} />
      <MainArea connection={connection} state={state} {...(channel ? { channel } : {})} />
      <MemberList state={state} />
    </div>
  );
}

interface SidebarProps {
  readonly server: { readonly connection: ServerConnection; readonly state: ServerState };
  readonly selected: number | undefined;
  readonly select: (channelId: number) => void;
}

/** The server's name and menu, its connection, its channels, and the member's card. */
function Sidebar({ server: { connection, state }, selected, select }: SidebarProps) {
  const { t } = useI18n();
  const channelMenu = useChannelMenu(connection);
  const events = {
    select,
    menu: (channel: Channel, at: MenuPlacement, opener: HTMLElement) =>
      channelMenu.open({ channel, at, opener }),
  };
  return (
    <div className="sidebar">
      <SidebarHeader connection={connection} state={state} />
      <nav className="sidebar__nav" aria-labelledby="channels-title">
        <h2 id="channels-title" className="section-title">
          {t('shell.channels')}
        </h2>
        <ChannelList
          server={{ origin: connection.server.origin, state }}
          selected={selected}
          on={events}
        />
        {channelMenu.element}
      </nav>
      <Me state={state} />
    </div>
  );
}

/** The server's name with its menu, and its connection. */
function SidebarHeader({
  connection,
  state,
}: {
  connection: ServerConnection;
  state: ServerState;
}) {
  return (
    <header className="sidebar__header">
      <div className="sidebar__heading">
        <h1 className="sidebar__title" tabIndex={-1}>
          {connection.server.name}
        </h1>
        <ServerMenuButton connection={connection} />
      </div>
      <StatusBadge state={state} retry={() => connection.retry()} />
    </header>
  );
}

/** The channel chosen on this server, kept by the navigation while others are visited. */
function useChosenChannel(origin: string) {
  const { navigation } = useServices();
  const chosen = useSyncExternalStore(navigation.subscribe, () => navigation.channel(origin));
  return { chosen, select: (channelId: number) => navigation.select(origin, channelId) };
}

/** Tells the navigation which channel is on screen, for notifications. */
function useViewing(origin: string, channelId: number | undefined) {
  const { navigation } = useServices();
  useEffect(() => {
    navigation.view(channelId === undefined ? undefined : { origin, channelId });
    return () => navigation.view(undefined);
  }, [navigation, origin, channelId]);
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
