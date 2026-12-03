import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { createTranslator } from '../i18n/translate';
import { activityText, daysAgo, isRecent, lastActive, RECENT_DAYS } from './recovery-activity';
import { DAY } from './recovery-api';

/** 2027-01-15 at 15:00 UTC. */
const NOW = 1_800_025_200;
const TODAY = Math.floor(NOW / DAY) * DAY;
const seen = (days: number | undefined) =>
  build('Device', { lastSeenAt: days === undefined ? undefined : TODAY - days * DAY });

describe('the activity warning (ADR 0034)', () => {
  it('counts whole days before today, in UTC', () => {
    expect(daysAgo(TODAY, NOW)).toBe(0);
    expect(daysAgo(TODAY - DAY, NOW)).toBe(1);
    expect(daysAgo(TODAY - 20 * DAY, NOW)).toBe(20);
  });

  it('warns for a device seen on any of the last 14 days, and not before', () => {
    expect(RECENT_DAYS).toBe(14);
    expect(isRecent(seen(0), NOW)).toBe(true);
    expect(isRecent(seen(14), NOW)).toBe(true);
    expect(isRecent(seen(15), NOW)).toBe(false);
    expect(isRecent(seen(undefined), NOW)).toBe(false);
    expect(isRecent(undefined, NOW)).toBe(false);
  });

  it('takes the device seen last, ignoring devices never seen', () => {
    const [old, recent, never] = [seen(30), seen(2), seen(undefined)];
    expect(lastActive([old, never, recent])).toBe(recent);
    expect(lastActive([never])).toBeUndefined();
  });

  it('says when each device was active, in both languages', () => {
    const context = { now: NOW, date: () => '1 Dec 2026' };
    const en = createTranslator('en').t;
    const pt = createTranslator('pt-BR').t;
    expect(activityText(en, seen(0), context)).toBe('Active today');
    expect(activityText(en, seen(1), context)).toBe('Active yesterday');
    expect(activityText(en, seen(3), context)).toBe('Active 3 days ago');
    expect(activityText(en, seen(45), context)).toBe('Last active on 1 Dec 2026');
    expect(activityText(en, seen(undefined), context)).toBe(
      'Not seen since the server began recording',
    );
    expect(activityText(pt, seen(3), context)).toBe('Ativo há 3 dias');
  });
});
