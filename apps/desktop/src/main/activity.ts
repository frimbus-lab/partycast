// Live media as the renderer last reported it (ADR 0014): the tray shows it while the
// window is hidden, and the updater never restarts the app during a call because of it.

import { isBusy, isMediaActivity, type MediaActivity, NO_MEDIA } from '../shared/updates';

type Listener = (activity: MediaActivity) => void;

/** The main window, as far as telling that its page is gone goes. */
export interface ReportingWindow {
  on(event: 'closed', listener: () => void): unknown;
  readonly webContents: {
    on(event: 'render-process-gone' | 'did-navigate', listener: () => void): unknown;
  };
}

export class MediaActivityStore {
  private current: MediaActivity = NO_MEDIA;
  private readonly listeners = new Set<Listener>();

  readonly get = (): MediaActivity => this.current;

  /** Whether a restart now would cut the person off. */
  readonly busy = (): boolean => isBusy(this.current);

  /** Takes a report from IPC; throws a TypeError on anything but exactly its booleans. */
  report(value: unknown): void {
    if (!isMediaActivity(value)) {
      throw new TypeError('Media activity must be exactly its booleans');
    }
    this.current = value;
    for (const listener of this.listeners) {
      listener(this.current);
    }
  }

  /** The renderer is gone, and its media with it. */
  reset(): void {
    this.report(NO_MEDIA);
  }

  /**
   * Forgets what `window`'s page reported once that page is gone: crashed, reloaded (a
   * new page has left voice, and reports afresh), or closed with its window.
   */
  followPage(window: ReportingWindow): void {
    const reset = () => this.reset();
    window.webContents.on('render-process-gone', reset);
    window.webContents.on('did-navigate', reset);
    window.on('closed', reset);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
