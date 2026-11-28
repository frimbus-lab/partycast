import { describe, expect, it, vi } from 'vitest';

import { fakeBridge } from '../test-support/bridge';
import { TEST_STATUS } from '../test-support/updates';
import { UNKNOWN_STATUS, UpdatesClient } from './updates-client';

describe('UpdatesClient', () => {
  it('knows nothing until it loads, then follows every change', async () => {
    const bridge = fakeBridge();
    const client = new UpdatesClient(bridge.updates);
    const listener = vi.fn();
    client.subscribe(listener);
    expect(client.get()).toBe(UNKNOWN_STATUS);
    await client.load();
    expect(client.get()).toEqual(TEST_STATUS);
    bridge.changeUpdates({ ...TEST_STATUS, phase: 'checking' });
    expect(client.get().phase).toBe('checking');
    expect(listener).toHaveBeenCalledTimes(2);
    await client.load();
    expect(bridge.updates.onChange).toHaveBeenCalledOnce();
  });

  it('keeps a change reported while it loads', async () => {
    const bridge = fakeBridge();
    let answer: (status: typeof TEST_STATUS) => void = () => undefined;
    bridge.updates.status.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const client = new UpdatesClient(bridge.updates);
    const loading = client.load();
    bridge.changeUpdates({ ...TEST_STATUS, phase: 'ready', latest: '2.0.0' });
    answer(TEST_STATUS);
    await loading;
    expect(client.get().phase).toBe('ready');
  });

  it('stays unknown when the main process does not answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const bridge = fakeBridge();
    bridge.updates.status.mockRejectedValue(new Error('no handler'));
    const client = new UpdatesClient(bridge.updates);
    await client.load();
    expect(client.get()).toBe(UNKNOWN_STATUS);
  });

  it('checks, updates and opens release notes, saying whether it could ask', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const bridge = fakeBridge();
    const client = new UpdatesClient(bridge.updates);
    bridge.updates.check.mockResolvedValue({ ...TEST_STATUS, latest: '2.0.0' });
    await expect(client.check()).resolves.toBe(true);
    expect(client.get().latest).toBe('2.0.0');
    await expect(client.update()).resolves.toBe(true);
    await expect(client.openReleaseNotes()).resolves.toBe(true);
    bridge.updates.update.mockRejectedValue(new Error('gone'));
    await expect(client.update()).resolves.toBe(false);
  });
});
