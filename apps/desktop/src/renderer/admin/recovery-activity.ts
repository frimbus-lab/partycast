// When a member's devices were last active, as the recovery link dialog says it (ADR 0034,
// "Limiting impersonation"). The server gives each device's last sign-in to the day, as
// 00:00 UTC (chat.md §11), so "active in the last 14 days" means the day it was seen may
// overlap them: a device seen on the day 14 days ago counts, since it may have been online
// fewer than 14 × 24 hours ago. Someone who lost every device would not have been.

import type { Device } from '@partycast/protocol';

import type { Translate } from '../i18n/types';
import { DAY } from './recovery-api';

/** Days within which a device's activity warns the admin. */
export const RECENT_DAYS = 14;

/** Days shown as "n days ago"; older ones show their date. */
const COUNTED_DAYS = 30;

/** How many whole days before today (UTC) `lastSeenAt` is; 0 is today. */
export function daysAgo(lastSeenAt: number, now: number): number {
  const today = Math.floor(now / DAY) * DAY;
  return Math.max(0, Math.round((today - lastSeenAt) / DAY));
}

/** The device among `devices` that was active last, if any was seen at all. */
export function lastActive(devices: readonly Device[]): Device | undefined {
  return devices
    .filter((device) => device.lastSeenAt !== undefined)
    .reduce<Device | undefined>(
      (latest, device) =>
        latest === undefined || (device.lastSeenAt ?? 0) > (latest.lastSeenAt ?? 0)
          ? device
          : latest,
      undefined,
    );
}

/** Whether a device may have been online in the last 14 days, `now` in Unix seconds. */
export function isRecent(device: Device | undefined, now: number): boolean {
  return device?.lastSeenAt !== undefined && daysAgo(device.lastSeenAt, now) <= RECENT_DAYS;
}

/** "today", "yesterday" or "3 days ago"; `undefined` for a day too long ago to count. */
export function whenActive(t: Translate, lastSeenAt: number, now: number): string | undefined {
  const days = daysAgo(lastSeenAt, now);
  if (days === 0) {
    return t('recoveryLinks.today');
  }
  if (days === 1) {
    return t('recoveryLinks.yesterday');
  }
  return days <= COUNTED_DAYS ? t('recoveryLinks.daysAgo', { count: days }) : undefined;
}

/** A device's line in the dialog: when it was last active, or that it never was seen. */
export function activityText(
  t: Translate,
  device: Device,
  context: { readonly now: number; readonly date: (seconds: number) => string },
): string {
  if (device.lastSeenAt === undefined) {
    return t('recoveryLinks.neverSeen');
  }
  const when = whenActive(t, device.lastSeenAt, context.now);
  return when === undefined
    ? t('recoveryLinks.activeOn', { date: context.date(device.lastSeenAt) })
    : t('recoveryLinks.activeWhen', { when });
}
