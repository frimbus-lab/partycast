import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openNotifications } from './setup';

const ORIGIN = 'https://amigos.example';
let profile: string;

beforeEach(async () => {
  profile = await mkdtemp(join(tmpdir(), 'partycast-notifications-'));
});

afterEach(async () => {
  await rm(profile, { recursive: true, force: true });
});

describe('opening the notifications', () => {
  it('stores the settings in a private file in the profile, and shows through the ports', async () => {
    const show = vi.fn(() => undefined);
    const options = {
      profile,
      show,
      badge: vi.fn(),
      open: vi.fn(),
      serverName: (origin: string) => (origin === ORIGIN ? 'Os Amigos' : undefined),
      locale: () => 'en' as const,
      timers: { setTimeout, clearTimeout },
    };
    const { handlers, center } = await openNotifications(options);
    await handlers.update({ scope: { origin: ORIGIN }, level: 'all' });
    const file = join(profile, 'notification-settings.json');
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ version: 1 });
    const reopened = await openNotifications(options);
    expect(reopened.handlers.settings().servers[ORIGIN]?.level).toBe('all');
    const request = {
      origin: ORIGIN,
      channelId: 1,
      messageId: 2,
      channel: 'b',
      author: 'c',
      body: 'd',
      mention: false,
    };
    expect(handlers.show(request)).toBe(true);
    expect(show).toHaveBeenCalledOnce();
    center.stop();
    reopened.center.stop();
  });
});
