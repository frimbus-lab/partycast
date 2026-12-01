// One server: its channels beside the main area, and its members where there is room
// (members-panel.ts); or, while the member is in voice there, the voice view in place of
// both until they go back to chat.

import type { Channel } from '@partycast/protocol';
import { Hourglass, MessageSquareText } from 'lucide-react';
import { useEffect, useRef, useSyncExternalStore } from 'react';

import { AdminDialogs, useAdministration } from '../admin/AdminDialogs';
import type { Administration } from '../admin/menu-entries';
import { canManageChannels } from '../admin/roles';
import type { AdminServer } from '../admin/server';
import { useServices } from '../app/services';
import { ChannelView } from '../chat/ChannelView';
import { ChatBoundary } from '../chat/ChatBoundary';
import { useI18n } from '../i18n/context';
import { ConnectionBanner } from '../network/ConnectionBanner';
import { PictureOrigin } from '../profile/usePicture';
import { useProfileNotice } from '../profile/useProfileNotice';
import { SettingsButton } from '../settings/SettingsButton';
import { useServerState } from '../store/hooks';
import type { ServerConnection } from '../store/server-connection';
import { presenceOf, type ServerState } from '../store/server-state';
import { PlusIcon } from '../ui/icons';
import type { MenuPlacement } from '../ui/Menu';
import { EmptyState } from '../ui/placeholders';
import { Tooltip } from '../ui/Tooltip';
import { VoiceChannels } from '../voice/VoiceChannels';
import { VoicePanel } from '../voice/VoicePanel';
import { useVoiceShown } from '../voice/view/useWatch';
import { VoiceView } from '../voice/view/VoiceView';
import { Avatar } from './Avatar';
import { ChannelList } from './ChannelList';
import { MemberList, roleLabel } from './MemberList';
import { NewMemberNotes } from './NewMemberNotes';
import { ServerIcon } from './ServerIcon';
import { ServerMenuButton, useChannelMenu } from './ShellMenus';
import { StatusButton, StatusLine, useConnectionStatus } from './StatusBadge';
import { MembersPanelContext, useMembersPanel } from './useMembersPanel';

export function ServerView({ connection }: { connection: ServerConnection }) {
  const state = useServerState(connection);
  const { origin } = connection.server;
  const { chosen, select } = useChosenChannel(origin);
  const channel = state.channels.find((c) => c.id === chosen) ?? state.channels[0];
  const voiceShown = useVoiceShown(origin);
  useViewing(origin, voiceShown ? undefined : channel?.id);
  const members = useMembersPanel(origin);
  const layout = voiceShown ? 'hidden server--voice' : members.view;
  return (
    <PictureOrigin value={origin}>
      <div className={`server server--members-${layout}`}>
        <Sidebar server={{ connection, state }} selected={channel?.id} select={select} />
        {voiceShown ? (
          <VoiceView server={{ origin, state }} />
        ) : (
          <MembersPanelContext value={members}>
            <MainArea connection={connection} state={state} {...(channel ? { channel } : {})} />
          </MembersPanelContext>
        )}
        {voiceShown || members.view === 'hidden' ? null : (
          <MemberList state={state} panel={members} server={{ connection, state }} />
        )}
      </div>
    </PictureOrigin>
  );
}

interface SidebarProps {
  readonly server: AdminServer;
  readonly selected: number | undefined;
  readonly select: (channelId: number) => void;
}

/**
 * The server's name and menu, its connection, its channels, the member's card, and the
 * administration dialogs their role allows.
 */
function Sidebar({ server, selected, select }: SidebarProps) {
  const root = useRef<HTMLDivElement>(null);
  const administration = useAdministration(server, root);
  return (
    <div className="sidebar" ref={root}>
      <SidebarHeader server={server} admin={administration.admin} />
      <SidebarChannels
        server={server}
        administration={administration}
        current={{ selected, select }}
      />
      <VoicePanel here={server.connection.server.origin} />
      <Me state={server.state} />
      <AdminDialogs
        server={server}
        dialog={administration.dialog}
        on={{ close: administration.close, select }}
      />
    </div>
  );
}

interface SidebarChannelsProps {
  readonly server: AdminServer;
  readonly administration: ReturnType<typeof useAdministration>;
  readonly current: Pick<SidebarProps, 'selected' | 'select'>;
}

/** The channels with their menu, and why moving one failed. */
function SidebarChannels({ server, administration, current }: SidebarChannelsProps) {
  const { connection, state } = server;
  const { admin, moves } = administration;
  const channelMenu = useChannelMenu(connection, admin);
  const profileNotice = useProfileNotice(connection);
  const events = {
    select: current.select,
    menu: (channel: Channel, at: MenuPlacement, opener: HTMLElement) =>
      channelMenu.open({ channel, at, opener }),
  };
  return (
    <nav className="sidebar__nav" aria-labelledby="channels-title">
      <ChannelsHeading admin={admin} />
      <ChannelList
        server={{ origin: connection.server.origin, state }}
        selected={current.selected}
        on={events}
      />
      <Notice text={moves.notice} dismiss={moves.dismiss} />
      <Notice {...profileNotice} />
      <Notice {...administration.leaving} />
      <NewMemberNotes server={server} admin={admin} />
      {channelMenu.element}
      <VoiceChannels server={server} admin={admin} />
    </nav>
  );
}

/** A change the server refused, until dismissed. */
function Notice({ text, dismiss }: { text: string | undefined; dismiss(): void }) {
  const { t } = useI18n();
  if (!text) {
    return null;
  }
  return (
    <p className="note note--error sidebar__notice" role="alert">
      {text}{' '}
      <button type="button" className="text-button" onClick={dismiss}>
        {t('admin.dismiss')}
      </button>
    </p>
  );
}

/** "Text channels", with a button that creates one for those who may. */
function ChannelsHeading({ admin }: { admin: Administration }) {
  const { t } = useI18n();
  const label = t('admin.channels.create');
  return (
    <div className="channels-heading">
      <h2 id="channels-title" className="section-title" tabIndex={-1}>
        {t('shell.channels')}
      </h2>
      {canManageChannels(admin.me) ? (
        <Tooltip content={label}>
          <button
            type="button"
            className="icon-button channels-heading__add"
            aria-label={label}
            onClick={() => admin.open({ kind: 'createChannel' })}
          >
            <PlusIcon />
          </button>
        </Tooltip>
      ) : null}
    </div>
  );
}

/**
 * The server's name with its menu and its connection, in a band as tall as the chat's and
 * the members' headers; and, under it, the connection in words while it is not well.
 */
function SidebarHeader({ server, admin }: { server: AdminServer; admin: Administration }) {
  const { connection } = server;
  const { status, panel } = useConnectionStatus(connection);
  return (
    <>
      <header className="sidebar__header">
        {server.state.server.icon ? (
          <ServerIcon
            origin={connection.server.origin}
            name={connection.server.name}
            icon={server.state.server.icon}
            className="sidebar__icon"
          />
        ) : null}
        <h1 className="sidebar__title" tabIndex={-1}>
          {connection.server.name}
        </h1>
        <StatusButton status={status} />
        <ServerMenuButton connection={connection} admin={admin} />
      </header>
      <StatusLine status={status} />
      {panel}
    </>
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
      <main id="content" className="main main--empty connection-anchor" tabIndex={-1}>
        <ConnectionBanner connection={connection} />
        {state.me?.role === 'newMember' ? (
          <EmptyState icon={Hourglass} title={t('shell.waitingTitle')}>
            {t('shell.waitingForApproval')}
          </EmptyState>
        ) : (
          <EmptyState icon={MessageSquareText} title={t('shell.noChannelPlaceholder')} />
        )}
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
          <Avatar
            name={state.me.nickname}
            presence={presenceOf(state, state.me.id)}
            picture={state.me.avatar}
          />
          <span className="me__name">{state.me.nickname}</span>
          <span className="me__role">{roleLabel(t, state.me.role)}</span>
        </p>
      ) : null}
      <SettingsButton />
    </footer>
  );
}
