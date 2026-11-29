// The administration part of the channel and server menus, offered only to roles that may
// use it (chat.md §1): rename, move and delete a channel; invite people and open the
// server settings; and, for every member, one's profile on the server. Pure: the menus pass
// in the member and what each entry does.

import type { Channel, Member } from '@partycast/protocol';
import {
  ArrowDown,
  ArrowUp,
  LogOut,
  Pencil,
  Settings,
  Trash2,
  UserPen,
  UserPlus,
} from 'lucide-react';

import type { Translate } from '../i18n/types';
import type { MenuEntry } from '../ui/Menu';
import type { AdminDialog } from './AdminDialogs';
import { canManageChannels, canOpenSettings, invitableRoles } from './roles';

export interface Administration {
  readonly me: Member | undefined;
  /** The server's channels in display order, for moving one. */
  readonly channels: readonly Channel[];
  open(dialog: AdminDialog): void;
  move(channel: Channel, offset: -1 | 1): void;
  /** Leaves the server, after the main process asks (chat.md §9). */
  leave(): void;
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
    {
      kind: 'item',
      key: 'rename',
      label: t('admin.channels.rename'),
      icon: Pencil,
      select: rename,
    },
    ...moveEntries(t, admin, channel),
    {
      kind: 'item',
      key: 'delete',
      label: t('admin.channels.delete'),
      icon: Trash2,
      danger: true,
      select: () => admin.open({ kind: 'deleteChannel', channel }),
    },
  ];
}

/** Invite people, for anyone who may invite, and the settings for moderators and above. */
export function serverAdminEntries(t: Translate, admin: Administration): MenuEntry[] {
  const entries: MenuEntry[] = [];
  if (invitableRoles(admin.me).length > 0) {
    const open = () => admin.open({ kind: 'invite' });
    const label = t('admin.invite.open');
    entries.push({ kind: 'item', key: 'invite', label, icon: UserPlus, select: open });
  }
  if (canOpenSettings(admin.me)) {
    const open = () => admin.open({ kind: 'settings' });
    const label = t('admin.settings.open');
    entries.push({ kind: 'item', key: 'settings', label, icon: Settings, select: open });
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
    { kind: 'item', key: 'profile', label: t('profile.open'), icon: UserPen, select: open },
    { kind: 'separator', key: 'profile-separator' },
  ];
}

/** Leave server, for every member, after a separator: last, away from everyday entries. */
export function leaveEntries(t: Translate, admin: Administration): MenuEntry[] {
  if (!admin.me) {
    return [];
  }
  return [
    { kind: 'separator', key: 'leave-separator' },
    {
      kind: 'item',
      key: 'leave',
      label: t('shell.leave'),
      icon: LogOut,
      danger: true,
      select: admin.leave,
    },
  ];
}

/** Move up and Move down, each only where the channel can go. */
function moveEntries(t: Translate, admin: Administration, channel: Channel): MenuEntry[] {
  const index = admin.channels.findIndex((c) => c.id === channel.id);
  const moves = [
    { key: 'up', label: t('admin.channels.moveUp'), icon: ArrowUp, offset: -1, can: index > 0 },
    {
      key: 'down',
      label: t('admin.channels.moveDown'),
      icon: ArrowDown,
      offset: 1,
      can: index >= 0 && index < admin.channels.length - 1,
    },
  ] as const;
  return moves
    .filter((move) => move.can)
    .map(({ key, label, icon, offset }) => ({
      kind: 'item',
      key,
      label,
      icon,
      select: () => admin.move(channel, offset),
    }));
}
