import { describe, expect, it, vi } from 'vitest';

import { emptySettings } from '../../shared/notifications';
import { NotificationSettingsStore, parseSettings, serializeSettings } from './settings-store';

const ORIGIN = 'https://amigos.example';

function memory(text?: string) {
  const stored = { text };
  return {
    stored,
    storage: {
      read: () => Promise.resolve(stored.text),
      write: vi.fn((next: string) => {
        stored.text = next;
        return Promise.resolve();
      }),
    },
  };
}

describe('the notification settings file', () => {
  it('starts from the defaults, and stores each change in order', async () => {
    const { stored, storage } = memory();
    const store = await NotificationSettingsStore.load(storage);
    expect(store.get()).toEqual(emptySettings);
    const first = store.change({ scope: { origin: ORIGIN }, level: 'all' });
    const second = store.change({ scope: { origin: ORIGIN, channelId: 2 }, muteUntil: 10 });
    await Promise.all([first, second]);
    const expected = {
      servers: { [ORIGIN]: { level: 'all', channels: { '2': { muteUntil: 10 } } } },
    };
    expect(store.get()).toEqual(expected);
    expect(parseSettings(stored.text)).toEqual(expected);
    const reloaded = await NotificationSettingsStore.load(storage);
    expect(reloaded.get()).toEqual(expected);
  });

  it('keeps the settings as they were when a write fails, and goes on', async () => {
    const { storage } = memory();
    const store = await NotificationSettingsStore.load(storage);
    storage.write.mockRejectedValueOnce(new Error('disk full'));
    await expect(store.change({ scope: { origin: ORIGIN }, level: 'all' })).rejects.toThrow(
      'disk full',
    );
    expect(store.get()).toEqual(emptySettings);
    await store.change({ scope: { origin: ORIGIN }, level: 'nothing' });
    expect(store.get().servers[ORIGIN]?.level).toBe('nothing');
  });

  it('uses the defaults for a file it cannot read', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(parseSettings('not json')).toEqual(emptySettings);
    expect(parseSettings(JSON.stringify({ version: 2, servers: {} }))).toEqual(emptySettings);
    expect(parseSettings('null')).toEqual(emptySettings);
    expect(warn).toHaveBeenCalledTimes(3);
    expect(parseSettings(serializeSettings(emptySettings))).toEqual(emptySettings);
  });
});
