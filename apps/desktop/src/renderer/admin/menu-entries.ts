// The administration part of the channel and server menus, offered only to roles that may
// use it (chat.md §1): rename, move and delete a channel; invite people and open the
// server settings; and, for every member, one's profile on the server. Pure: the menus pass
// in the member and what each entry does.

import type { Channel, Member } from '@partycast/protocol';

import type { Translate } from '../i18n/types';
import type { MenuEntry } from '../ui/Menu';
import type { AdminDialog } from './AdminDialogs';
import { canManageChannels, canManageServer, invitableRoles } from './roles';

export interface Administration {
  readonly me: Member | undefined;
  /** The server's channels in display order, for moving one. */
  readonly channels: readonly Channel[];
  open(dialog: AdminDialog): void;
  move(channel: Channel, offset: -1 | 1): void;
}

/** Rename, move up or down where it can go, and delete, after a separator. */
export function channelAdminEntries(
  t: Translate,
  admin: Administration,
  channel: Channel,
): MenuEntry[] {
  if (!canManageChannels(admin.me)) {
    return [];
  }
  const rename = () => admin.open({ kind: 'renameChannel', channel });
  return [
    { kind: 'separator', key: 'admin-separator' },
    { kind: 'item', key: 'rename', label: t('admin.channels.rename'), select: rename },
    ...moveEntries(t, admin, channel),
    {
      kind: 'item',
      key: 'delete',
      label: t('admin.channels.delete'),
      danger: true,
      select: () => admin.open({ kind: 'deleteChannel', channel }),
    },
  ];
}

/** Invite people, for anyone who may invite, and the settings for admins, then a separator. */
export function serverAdminEntries(t: Translate, admin: Administration): MenuEntry[] {
  const entries: MenuEntry[] = [];
  if (invitableRoles(admin.me).length > 0) {
    const open = () => admin.open({ kind: 'invite' });
    entries.push({ kind: 'item', key: 'invite', label: t('admin.invite.open'), select: open });
  }
  if (canManageServer(admin.me)) {
    const open = () => admin.open({ kind: 'settings' });
    entries.push({ kind: 'item', key: 'settings', label: t('admin.settings.open'), select: open });
  }
  return entries.length === 0 ? [] : [...entries, { kind: 'separator', key: 'admin-separator' }];
}

/** One's profile on this server, for every member (ADR 0011), then a separator. */
export function profileEntries(t: Translate, admin: Administration): MenuEntry[] {
  if (!admin.me) {
    return [];
  }
  const open = () => admin.open({ kind: 'profile' });
  return [
    { kind: 'item', key: 'profile', label: t('profile.open'), select: open },
    { kind: 'separator', key: 'profile-separator' },
  ];
}

/** Move up and Move down, each only where the channel can go. */
function moveEntries(t: Translate, admin: Administration, channel: Channel): MenuEntry[] {
  const index = admin.channels.findIndex((c) => c.id === channel.id);
  const moves = [
    { key: 'up', label: t('admin.channels.moveUp'), offset: -1, can: index > 0 },
    {
      key: 'down',
      label: t('admin.channels.moveDown'),
      offset: 1,
      can: index >= 0 && index < admin.channels.length - 1,
    },
  ] as const;
  return moves
    .filter((move) => move.can)
    .map(({ key, label, offset }) => ({
      kind: 'item',
      key,
      label,
      select: () => admin.move(channel, offset),
    }));
}
