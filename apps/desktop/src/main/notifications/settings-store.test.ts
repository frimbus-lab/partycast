import { describe, expect, it, vi } from 'vitest';

import { emptySettings } from '../../shared/notifications';
import { MemoryFile } from '../test-support/devices';
import { NotificationSettingsStore, notificationSettingsFile } from './settings-store';

const ORIGIN = 'https://amigos.example';

describe('the notification settings file', () => {
  it('starts from the defaults, and stores each change in order', async () => {
    const storage = new MemoryFile();
    const store = await NotificationSettingsStore.load(storage);
    expect(store.get()).toEqual(emptySettings);
    const first = store.change({ scope: { origin: ORIGIN }, level: 'all' });
    const second = store.change({ scope: { origin: ORIGIN, channelId: 2 }, muteUntil: 10 });
    await Promise.all([first, second]);
    const expected = {
      servers: { [ORIGIN]: { level: 'all', channels: { '2': { muteUntil: 10 } } } },
    };
    expect(store.get()).toEqual(expected);
    expect(storage.writes).toHaveLength(2);
    expect(storage.text).toBe(`${JSON.stringify({ version: 1, ...expected }, null, 2)}\n`);
    const reloaded = await NotificationSettingsStore.load(storage);
    expect(reloaded.get()).toEqual(expected);
  });

  it('keeps the settings as they were when a write fails, and goes on', async () => {
    const storage = new MemoryFile();
    const store = await NotificationSettingsStore.load(storage);
    storage.failWrites = true;
    await expect(store.change({ scope: { origin: ORIGIN }, level: 'all' })).rejects.toThrow(
      'disk full',
    );
    expect(store.get()).toEqual(emptySettings);
    storage.failWrites = false;
    await store.change({ scope: { origin: ORIGIN }, level: 'nothing' });
    expect(store.get().servers[ORIGIN]?.level).toBe('nothing');
  });

  it.each([
    'not json',
    '{"version":1,"servers":[]}',
    '{"version":1,"servers":{"x":{"level":"loud"}}}',
  ])('uses the defaults for %s, and leaves it for the next change to replace', async (text) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const storage = new MemoryFile(text);
    const store = await NotificationSettingsStore.load(storage);
    expect(store.get()).toEqual(emptySettings);
    expect(storage.text).toBe(text);
    expect(storage.asides).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    await store.change({ scope: { origin: ORIGIN }, level: 'all' });
    expect(notificationSettingsFile.parse(storage.text ?? '').servers[ORIGIN]?.level).toBe('all');
  });
});
