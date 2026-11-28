import { describe, expect, it, vi } from 'vitest';

import { hasOwner, STATUS_NOTIFIER_QUERY, trayHostAvailable } from './host';

const reply = (value: boolean) =>
  `method return time=1.0 sender=org.freedesktop.DBus -> destination=:1.9 serial=3\n   boolean ${value}\n`;

describe('the system tray host', () => {
  it('reads the bus’s answer', () => {
    expect(hasOwner(reply(true))).toBe(true);
    expect(hasOwner(reply(false))).toBe(false);
    expect(hasOwner('boolean truer')).toBe(false);
    expect(hasOwner('')).toBe(false);
  });

  it('is always there on Windows and macOS', async () => {
    const run = vi.fn();
    expect(await trayHostAvailable('win32', run)).toBe(true);
    expect(await trayHostAvailable('darwin', run)).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  it('asks the session bus on Linux for the StatusNotifier watcher', async () => {
    const run = vi.fn(() => Promise.resolve(reply(true)));
    expect(await trayHostAvailable('linux', run)).toBe(true);
    expect(run).toHaveBeenCalledWith('dbus-send', STATUS_NOTIFIER_QUERY);
    run.mockResolvedValue(reply(false));
    expect(await trayHostAvailable('linux', run)).toBe(false);
  });

  it('counts as missing when the bus cannot be asked', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const run = vi.fn(() => Promise.reject(new Error('spawn dbus-send ENOENT')));
    expect(await trayHostAvailable('linux', run)).toBe(false);
  });
});
