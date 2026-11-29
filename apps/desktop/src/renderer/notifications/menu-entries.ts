// The notification part of the channel and server menus: the level (a channel can also
// follow its server), and mute for a while or until lifted. Pure: the menus pass in the
// settings, the time and how to change them.

import { Bell } from 'lucide-react';

import {
  MUTE_FOREVER,
  NOTIFY_LEVELS,
  type NotificationSettings,
  type NotifyLevel,
  resolve,
  type Scope,
  type SettingsChange,
} from '../../shared/notifications';
import type { Translate } from '../i18n/types';
import type { MenuEntry } from '../ui/Menu';

const MINUTE = 60_000;

/** Mute choices: how long, in milliseconds, and their message keys. */
export const MUTE_FOR = [
  { key: 'quarter', ms: 15 * MINUTE },
  { key: 'hour', ms: 60 * MINUTE },
  { key: 'evening', ms: 8 * 60 * MINUTE },
  { key: 'day', ms: 24 * 60 * MINUTE },
] as const;

export interface EntryContext {
  readonly t: Translate;
  readonly settings: NotificationSettings;
  /** Milliseconds since the epoch. */
  readonly now: number;
  /** A time of day or date, for "Muted until …". */
  readonly formatTime: (ms: number) => string;
  readonly change: (change: SettingsChange) => void;
}

export function notificationEntries(context: EntryContext, scope: Scope): MenuEntry[] {
  return [
    ...levelEntries(context, scope),
    { kind: 'separator', key: 'mute-separator' },
    ...muteEntries(context, scope),
  ];
}

function levelName(t: Translate, level: NotifyLevel): string {
  return t(`notifications.level.${level}`);
}

function levelEntries({ t, settings, now, change }: EntryContext, scope: Scope): MenuEntry[] {
  const effective = resolve(settings, scope, now);
  const channel = scope.channelId !== undefined;
  const entries: MenuEntry[] = [
    { kind: 'heading', key: 'levels', label: t('notifications.title') },
  ];
  if (channel) {
    const server = resolve(settings, { origin: scope.origin }, now).level;
    entries.push({
      kind: 'radio',
      key: 'inherit',
      label: t('notifications.inherit', { level: levelName(t, server) }),
      checked: effective.inherited,
      select: () => change({ scope, level: null }),
    });
  }
  for (const level of NOTIFY_LEVELS) {
    entries.push({
      kind: 'radio',
      key: level,
      label: levelName(t, level),
      checked: effective.level === level && !(channel && effective.inherited),
      select: () => change({ scope, level }),
    });
  }
  return entries;
}

function muteEntries(context: EntryContext, scope: Scope): MenuEntry[] {
  const server = context.settings.servers[scope.origin];
  const own =
    scope.channelId === undefined
      ? server?.muteUntil
      : server?.channels[scope.channelId]?.muteUntil;
  return own !== undefined && own > context.now
    ? mutedEntries(context, scope, own)
    : muteChoices(context, scope);
}

/** "Muted until …", and the way to lift it. */
function mutedEntries(
  { t, formatTime, change }: EntryContext,
  scope: Scope,
  until: number,
): MenuEntry[] {
  const label =
    until === MUTE_FOREVER
      ? t('notifications.mutedForever')
      : t('notifications.mutedUntil', { time: formatTime(until) });
  return [
    { kind: 'heading', key: 'muted', label },
    {
      kind: 'item',
      key: 'unmute',
      label: t('notifications.unmute'),
      icon: Bell,
      select: () => change({ scope, muteUntil: null }),
    },
  ];
}

function muteChoices({ t, now, change }: EntryContext, scope: Scope): MenuEntry[] {
  return [
    { kind: 'heading', key: 'mute', label: t('notifications.mute') },
    ...MUTE_FOR.map(({ key, ms }) => ({
      kind: 'item' as const,
      key,
      label: t(`notifications.muteFor.${key}`),
      select: () => change({ scope, muteUntil: now + ms }),
    })),
    {
      kind: 'item',
      key: 'forever',
      label: t('notifications.muteForever'),
      select: () => change({ scope, muteUntil: MUTE_FOREVER }),
    },
  ];
}
