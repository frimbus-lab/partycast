// The administration dialogs of one server, opened from its menus and the "+" beside its
// channels. A dialog stays open only while the member's role allows it and its channel
// exists: a demotion or another admin's deletion closes it for good, as the realtime
// events arrive, and focus moves somewhere that still exists.

import type { Channel } from '@partycast/protocol';
import { type RefObject, useEffect, useState } from 'react';
import { useRequest } from '../app/useRequest';
import type { RestClient, RestResult } from '../connection/rest';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { ServerProfileDialog } from '../profile/ServerProfileDialog';
import { useServerExit } from '../shell/useServerExit';
import type { ServerState } from '../store/server-state';
import { type FocusTarget, useFocusLater } from '../ui/useFocusLater';
import { updateChannel } from './api';
import { ChannelNameDialog, DeleteChannelDialog } from './ChannelDialogs';
import { type ChannelMove, moveChannel } from './channel-order';
import { InviteDialog } from './InviteDialog';
import type { Administration } from './menu-entries';
import { canManageChannels, canOpenSettings, invitableRoles } from './roles';
import { type ServerSection, ServerSettings } from './ServerSettings';
import type { AdminServer } from './server';

export type AdminDialog =
  | { readonly kind: 'createChannel'; readonly voice?: boolean }
  | { readonly kind: 'renameChannel'; readonly channel: Channel }
  | { readonly kind: 'deleteChannel'; readonly channel: Channel }
  | { readonly kind: 'invite' }
  | { readonly kind: 'settings'; readonly section?: ServerSection }
  | { readonly kind: 'profile' };

/** Finds, inside the server's sidebar, what to focus once a dialog has closed. */
export type FocusAfter = (sidebar: HTMLElement) => HTMLElement | null;

/**
 * The dialog open on this server, what the menus need to open one or move a channel, and
 * why the last move failed. `sidebar` is where focus goes looking after a dialog closes.
 */
export function useAdministration(server: AdminServer, sidebar: RefObject<HTMLElement | null>) {
  const { state } = server;
  const [dialog, setDialog] = useState<AdminDialog>();
  const focusLater = useFocusLater();
  const moves = useChannelMoves(server);
  const leaving = useServerExit(server.connection.server.origin, 'leave');
  const admin: Administration = {
    me: state.me,
    channels: state.channels,
    open: setDialog,
    move: (channel, offset) => moves.send(channel, moveChannel(state.channels, channel.id, offset)),
    leave: leaving.run,
  };
  const close = (after?: FocusAfter) => {
    setDialog(undefined);
    if (after) {
      const find: FocusTarget = () => (sidebar.current ? after(sidebar.current) : null);
      focusLater(find);
    }
  };
  return {
    admin,
    dialog,
    close,
    moves: { notice: moves.notice, dismiss: moves.dismiss },
    leaving: { text: leaving.notice, dismiss: leaving.dismiss },
  };
}

/**
 * Moving channels: each new position in turn, stopping at a refusal. A failure is told,
 * and the order refetched, since a renumbering may have stopped halfway.
 */
function useChannelMoves({ connection }: AdminServer) {
  const { t } = useI18n();
  const request = useRequest();
  const [moving, setMoving] = useState<string>();
  const send = (channel: Channel, moves: readonly ChannelMove[]) => {
    setMoving(channel.name);
    const refresh = () => connection.refreshChannels();
    request.run(() => sendMoves(connection.rest, moves), refresh, refresh);
  };
  const notice =
    request.failure &&
    t('admin.channels.moveFailed', {
      name: moving ?? '',
      reason: failureMessage(t, request.failure),
    });
  return { send, notice, dismiss: request.reset };
}

async function sendMoves(rest: RestClient, moves: readonly ChannelMove[]) {
  for (const move of moves) {
    const result = await updateChannel(rest, move.id, { position: move.position });
    if (!result.ok) {
      return result;
    }
  }
  return { ok: true, value: null } as RestResult<null>;
}

export interface AdminDialogsProps {
  readonly server: AdminServer;
  readonly dialog: AdminDialog | undefined;
  /** Closes the dialog, then focuses what `after` finds; `select` opens a new channel. */
  readonly on: { close(after?: FocusAfter): void; select(channelId: number): void };
}

const serverTitle: FocusAfter = (sidebar) => sidebar.querySelector('.sidebar__title');
const channelsTitle: FocusAfter = (sidebar) => sidebar.querySelector('#channels-title');

export function AdminDialogs({ server, dialog, on }: AdminDialogsProps) {
  const { connection, state } = server;
  const allowed = dialog === undefined || isAllowed(dialog, state);
  useEffect(() => {
    if (!allowed) {
      on.close(
        dialog?.kind === 'invite' || dialog?.kind === 'settings' || dialog?.kind === 'profile'
          ? serverTitle
          : channelsTitle,
      );
    }
  });
  if (!dialog || !allowed) {
    return null;
  }
  switch (dialog.kind) {
    case 'invite':
      return <InviteDialog connection={connection} me={state.me} close={() => on.close()} />;
    case 'settings':
      return <ServerSettings server={server} section={dialog.section} close={() => on.close()} />;
    case 'profile':
      return <ServerProfileDialog connection={connection} close={() => on.close()} />;
    default:
      return <ChannelDialog server={server} dialog={dialog} on={on} />;
  }
}

/** Whether the member's role still allows `dialog`, and its channel still exists. */
function isAllowed(dialog: AdminDialog, state: ServerState): boolean {
  switch (dialog.kind) {
    case 'invite':
      return invitableRoles(state.me).length > 0;
    case 'settings':
      return canOpenSettings(state.me);
    case 'profile':
      return state.me !== undefined;
    case 'createChannel':
      return canManageChannels(state.me);
    default:
      return canManageChannels(state.me) && current(state, dialog.channel) !== undefined;
  }
}

function current(state: ServerState, channel: Channel): Channel | undefined {
  return [...state.channels, ...state.voiceChannels].find((c) => c.id === channel.id);
}

type ChannelDialogProps = Omit<AdminDialogsProps, 'dialog'> & {
  readonly dialog: Exclude<AdminDialog, { kind: 'invite' | 'settings' | 'profile' }>;
};

/** Creating a channel, or renaming or deleting one that still exists. */
function ChannelDialog({ server: { connection, state }, dialog, on }: ChannelDialogProps) {
  if (dialog.kind === 'createChannel') {
    const voice = dialog.voice === true;
    const close = (created?: Channel) => {
      on.close();
      if (created && !voice) {
        on.select(created.id);
      }
    };
    return <ChannelNameDialog connection={connection} voice={voice} close={close} />;
  }
  const channel = current(state, dialog.channel) ?? dialog.channel;
  if (dialog.kind === 'renameChannel') {
    return <ChannelNameDialog connection={connection} channel={channel} close={() => on.close()} />;
  }
  const deleted = () => on.close(neighbourOf(state.channels, channel));
  return (
    <DeleteChannelDialog
      connection={connection}
      channel={channel}
      on={{ close: on.close, deleted }}
    />
  );
}

/** The channel after `channel`, or before it when it was last; else the channel heading. */
function neighbourOf(channels: readonly Channel[], channel: Channel): FocusAfter {
  const index = channels.findIndex((c) => c.id === channel.id);
  const next = channels[index + 1] ?? channels[index - 1];
  return (sidebar) =>
    (next && sidebar.querySelector<HTMLElement>(`[data-channel="${next.id}"]`)) ??
    channelsTitle(sidebar);
}
