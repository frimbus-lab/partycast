import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import {
  allows,
  applyChange,
  emptySettings,
  isNotificationRequest,
  isNotificationSettings,
  isNotificationTarget,
  isSettingsChange,
  MAX_BODY_LENGTH,
  MUTE_FOREVER,
  type NotificationSettings,
  type NotifyLevel,
  nextMuteEnd,
  resolve,
  type SettingsChange,
} from './notifications';

const ORIGIN = 'https://amigos.example';

type Loose = { level?: NotifyLevel | undefined; muteUntil?: number | undefined };
const NOW = 1_800_000_000_000;
const channel = { origin: ORIGIN, channelId: 7 };

const level = fc.constantFrom<NotifyLevel>('all', 'mentions', 'nothing');
const mute = fc.option(fc.integer({ min: NOW - 1000, max: NOW + 1000 }), { nil: undefined });
const scope = fc.record({ level: fc.option(level, { nil: undefined }), muteUntil: mute });
const settingsOf = (server: Loose, own: typeof server) =>
  applyChange(applyChange(emptySettings, { scope: { origin: ORIGIN }, ...nulls(server) }), {
    scope: channel,
    ...nulls(own),
  });
/** A scope's settings as a change: unset fields stay unset. */
function nulls(settings: Loose): Omit<SettingsChange, 'scope'> {
  return { level: settings.level ?? null, muteUntil: settings.muteUntil ?? null };
}

describe('notification levels', () => {
  it('default to mentions only', () => {
    const effective = resolve(emptySettings, channel, NOW);
    expect(effective).toEqual({ level: 'mentions', inherited: true, mutedUntil: undefined });
    expect(allows(effective, true)).toBe(true);
    expect(allows(effective, false)).toBe(false);
  });

  test.prop([scope, scope, fc.boolean()])(
    'let a channel override its server, and a mute of either silence it',
    (server, own, mention) => {
      const effective = resolve(settingsOf(server, own), channel, NOW);
      expect(effective.level).toBe(own.level ?? server.level ?? 'mentions');
      expect(effective.inherited).toBe(own.level === undefined);
      const muted = [server.muteUntil, own.muteUntil].some(
        (until) => until !== undefined && until > NOW,
      );
      expect(effective.mutedUntil !== undefined).toBe(muted);
      const expected =
        !muted && (effective.level === 'all' || (effective.level === 'mentions' && mention));
      expect(allows(effective, mention)).toBe(expected);
    },
  );

  it('report the later of two mutes, and forget those that ended', () => {
    const settings = settingsOf({ muteUntil: NOW + 10 }, { muteUntil: MUTE_FOREVER });
    expect(resolve(settings, channel, NOW).mutedUntil).toBe(MUTE_FOREVER);
    expect(resolve(settingsOf({ muteUntil: NOW }, {}), channel, NOW).mutedUntil).toBeUndefined();
    expect(resolve(settings, { origin: ORIGIN }, NOW).mutedUntil).toBe(NOW + 10);
  });

  it('know when the next mute ends', () => {
    let settings = applyChange(emptySettings, { scope: channel, muteUntil: NOW + 50 });
    settings = applyChange(settings, { scope: { origin: ORIGIN }, muteUntil: NOW + 20 });
    settings = applyChange(settings, {
      scope: { origin: ORIGIN, channelId: 8 },
      muteUntil: MUTE_FOREVER,
    });
    expect(nextMuteEnd(settings, NOW)).toBe(NOW + 20);
    expect(nextMuteEnd(settings, NOW + 20)).toBe(NOW + 50);
    expect(nextMuteEnd(settings, NOW + 50)).toBeUndefined();
  });

  it('drop scopes left with nothing set', () => {
    let settings: NotificationSettings = applyChange(emptySettings, {
      scope: channel,
      level: 'all',
    });
    expect(settings.servers[ORIGIN]?.channels['7']).toEqual({ level: 'all' });
    settings = applyChange(settings, { scope: channel, muteUntil: NOW });
    settings = applyChange(settings, { scope: channel, level: null });
    expect(settings.servers[ORIGIN]?.channels['7']).toEqual({ muteUntil: NOW });
    settings = applyChange(settings, { scope: channel, muteUntil: null });
    expect(settings).toEqual(emptySettings);
    settings = applyChange(settings, { scope: { origin: ORIGIN }, level: 'nothing' });
    settings = applyChange(settings, { scope: channel, level: 'all' });
    settings = applyChange(settings, { scope: { origin: ORIGIN }, level: null });
    expect(settings.servers[ORIGIN]).toEqual({ channels: { '7': { level: 'all' } } });
  });
});

describe('notification messages over IPC', () => {
  const request = {
    origin: ORIGIN,
    channelId: 1,
    messageId: 2,
    channel: 'general',
    author: 'Bruno',
    body: 'hi',
    mention: true,
  };

  it('accept well-formed requests, targets and changes', () => {
    expect(isNotificationRequest(request)).toBe(true);
    expect(isNotificationTarget({ origin: ORIGIN, channelId: 1, messageId: 2 })).toBe(true);
    expect(isSettingsChange({ scope: channel, level: 'all' })).toBe(true);
    expect(isSettingsChange({ scope: { origin: ORIGIN }, muteUntil: null })).toBe(true);
  });

  it('refuse anything else', () => {
    for (const bad of [
      null,
      [],
      { ...request, body: 'x'.repeat(MAX_BODY_LENGTH + 1) },
      { ...request, mention: 'yes' },
      { ...request, channelId: 0 },
      { ...request, messageId: 1.5 },
      { ...request, author: 7 },
    ]) {
      expect(isNotificationRequest(bad)).toBe(false);
    }
    for (const bad of [
      { scope: channel },
      { scope: channel, level: 'loud' },
      { scope: channel, muteUntil: -1 },
      { scope: { origin: 3 }, level: 'all' },
      { scope: { origin: ORIGIN, channelId: -2 }, level: 'all' },
      { level: 'all' },
      'all',
    ]) {
      expect(isSettingsChange(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  test.prop([fc.anything()])('never take arbitrary values for requests or changes', (value) => {
    expect(isNotificationRequest(value)).toBe(false);
    expect(isSettingsChange(value)).toBe(false);
  });

  it('read back stored settings only when every entry is valid', () => {
    const stored = applyChange(applyChange(emptySettings, { scope: channel, level: 'all' }), {
      scope: { origin: ORIGIN },
      muteUntil: MUTE_FOREVER,
    });
    expect(isNotificationSettings(stored)).toBe(true);
    expect(isNotificationSettings({ servers: { [ORIGIN]: { channels: { x: {} } } } })).toBe(false);
    expect(isNotificationSettings({ servers: { [ORIGIN]: { level: 'loud', channels: {} } } })).toBe(
      false,
    );
    expect(isNotificationSettings({ servers: { [ORIGIN]: { channels: [] } } })).toBe(false);
    expect(isNotificationSettings({ servers: { [ORIGIN]: 1 } })).toBe(false);
    expect(isNotificationSettings({})).toBe(false);
  });
});
