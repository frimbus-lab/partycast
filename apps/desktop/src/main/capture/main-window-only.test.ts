import type { WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import { appAudioByMainWindow, settledByMainWindow } from './main-window-only';

const main = {} as WebContents;
const picker = {} as WebContents;

describe('the calls only the main window may make', () => {
  it('passes on how a share went from the main window, and nothing from another', async () => {
    const settled = vi.fn(() => Promise.resolve(null));
    const report = settledByMainWindow({ settled }, () => main);
    expect(await report(picker, { ok: true })).toBeNull();
    expect(settled).not.toHaveBeenCalled();
    await report(main, { ok: false, reason: 'denied' });
    expect(settled).toHaveBeenCalledExactlyOnceWith({ ok: false, reason: 'denied' });
    const noWindow = settledByMainWindow({ settled }, () => undefined);
    expect(await noWindow(main, { ok: true })).toBeNull();
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it("opens and closes the application's sound for the main window alone", () => {
    const appAudio = { open: vi.fn(), close: vi.fn() };
    const ipc = appAudioByMainWindow(appAudio, () => main);
    expect(ipc.open(picker)).toEqual({ ok: false, reason: 'notChosen' });
    ipc.close(picker);
    expect(appAudio.open).not.toHaveBeenCalled();
    expect(appAudio.close).not.toHaveBeenCalled();
    ipc.open(main);
    ipc.close(main);
    expect(appAudio.open).toHaveBeenCalledOnce();
    expect(appAudio.close).toHaveBeenCalledOnce();
  });
});
