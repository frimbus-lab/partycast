import { describe, expect, it, vi } from 'vitest';

import { applyChange, emptySettings, type NotificationSettings } from '../../shared/notifications';
import { MAX_BADGE, MAX_CHANNEL_SETTINGS, MAX_SHOWN_BODY, notificationHandlers } from './handlers';

const ORIGIN = 'https://amigos.example';
const NOW = 1_800_000_000_000;

function setup(settings: NotificationSettings = emptySettings) {
  let current = settings;
  const services = {
    store: {
      get: () => current,
      change: vi.fn((change) => {
        current = applyChange(current, change);
        return Promise.resolve(current);
      }),
    },
    center: { notify: vi.fn() },
    serverName: (origin: string) => (origin === ORIGIN ? 'Os Amigos' : undefined),
    badge: vi.fn(),
    now: () => NOW,
  };
  return { handlers: notificationHandlers(services), services };
}

const request = (overrides: Record<string, unknown> = {}) => ({
  origin: ORIGIN,
  channelId: 1,
  messageId: 2,
  channel: 'general',
  author: 'Bruno',
  body: 'hi',
  mention: true,
  ...overrides,
});

describe('notification IPC', () => {
  it('shows a valid request for a joined server that the settings allow', () => {
    const { handlers, services } = setup();
    expect(handlers.show(request())).toBe(true);
    expect(services.center.notify).toHaveBeenCalledWith({ ...request(), server: 'Os Amigos' });
  });

  it('names the server from its own registry, and cleans every text the renderer sends', () => {
    const { handlers, services } = setup();
    const sneaky = request({
      server: 'Bank of Somewhere',
      channel: '\u202egeneral\u0007',
      author: 'Bru\nno\u2066',
      body: `line one\r\nline two\u2028\u200e${'x'.repeat(250)}`,
    });
    expect(handlers.show(sneaky)).toBe(true);
    const [shown] = services.center.notify.mock.calls[0] ?? [];
    expect(shown).toMatchObject({ server: 'Os Amigos', channel: 'general', author: 'Bru no' });
    expect(shown?.body.startsWith('line one line two xxx')).toBe(true);
    expect([...(shown?.body ?? '')].length).toBeLessThanOrEqual(MAX_SHOWN_BODY);
    expect(shown?.body.endsWith('…')).toBe(true);
  });

  it('refuses malformed requests, unjoined servers and what the settings forbid', () => {
    const muted = applyChange(emptySettings, { scope: { origin: ORIGIN }, muteUntil: NOW + 1 });
    const { handlers, services } = setup(muted);
    expect(handlers.show(request())).toBe(false);
    const open = setup();
    for (const bad of [
      'hi',
      request({ origin: 'https://other.example' }),
      request({ origin: 'not an origin' }),
      request({ mention: false }),
      request({ body: 42 }),
    ]) {
      expect(open.handlers.show(bad)).toBe(false);
    }
    expect(services.center.notify).not.toHaveBeenCalled();
    expect(open.services.center.notify).not.toHaveBeenCalled();
  });

  it('stores valid settings changes for joined servers only', async () => {
    const { handlers, services } = setup();
    const settings = await handlers.update({
      scope: { origin: ORIGIN, channelId: 3 },
      level: 'all',
    });
    expect(settings.servers[ORIGIN]?.channels['3']).toEqual({ level: 'all' });
    expect(handlers.settings()).toBe(settings);
    await expect(handlers.update({ scope: { origin: ORIGIN }, level: 'loud' })).rejects.toThrow(
      TypeError,
    );
    await expect(
      handlers.update({ scope: { origin: 'https://other.example' }, level: 'all' }),
    ).rejects.toThrow(TypeError);
    expect(services.store.change).toHaveBeenCalledOnce();
  });

  it('keeps at most a few hundred channels per server, so the settings file stays small', async () => {
    let settings = emptySettings;
    for (let id = 1; id <= MAX_CHANNEL_SETTINGS; id += 1) {
      settings = applyChange(settings, { scope: { origin: ORIGIN, channelId: id }, level: 'all' });
    }
    const { handlers } = setup(settings);
    const extra = { scope: { origin: ORIGIN, channelId: MAX_CHANNEL_SETTINGS + 1 }, level: 'all' };
    await expect(handlers.update(extra)).rejects.toThrow(TypeError);
    const known = { scope: { origin: ORIGIN, channelId: 1 }, level: 'nothing' };
    await expect(handlers.update(known)).resolves.toBeDefined();
  });

  it('sets the badge to a count, capped, and refuses anything else', () => {
    const { handlers, services } = setup();
    handlers.setBadge(3);
    handlers.setBadge(10 ** 9);
    expect(services.badge.mock.calls).toEqual([[3], [MAX_BADGE]]);
    for (const bad of [-1, 1.5, '3', null, Number.NaN]) {
      expect(() => handlers.setBadge(bad)).toThrow(TypeError);
    }
  });
});
