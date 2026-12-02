// The main process's share picker as the app's window sees it (DesktopApi['capture']),
// for tests: it answers each pick with a choice unless told otherwise, takes every report
// of how a share went, and lets the test call a starting share off as the main process
// does (ADR 0036).

import { vi } from 'vitest';

import type { DesktopApi, ShareAbandoned } from '../../shared/api';

type Capture = DesktopApi['capture'];

export class FakeCapture {
  private readonly abandonedListeners = new Set<(reason: ShareAbandoned) => void>();

  readonly pick = vi.fn<Capture['pick']>(() =>
    Promise.resolve({ ok: true, audio: 'system', quality: 'standard' }),
  );
  /** By default the picker had closed: no next choice, so the app shows any failure. */
  readonly settled = vi.fn<Capture['settled']>(() => Promise.resolve(null));
  readonly cancel = vi.fn<Capture['cancel']>(() => Promise.resolve());
  readonly onAbandoned = vi.fn<Capture['onAbandoned']>((listener) => {
    this.abandonedListeners.add(listener);
    return () => this.abandonedListeners.delete(listener);
  });

  /** The main process calls the share starting off. */
  abandon(reason: ShareAbandoned): void {
    for (const listener of this.abandonedListeners) {
      listener(reason);
    }
  }
}
