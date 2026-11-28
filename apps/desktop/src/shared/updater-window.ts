// The updater window's contract (main/updates/window.ts). Kept apart from the app's, so
// the window's sandboxed preload bundles nothing it shares with the app's preload.

import type { Locale } from './locale';
import type { AppearanceSettings } from './settings';
import type { Theme } from './themes/theme';
import type { UpdateStatus } from './updates';

/** The updater window's bridge (preload/updater.ts). */
export interface UpdaterWindowApi {
  /** The look and language to draw in, and the status now. */
  request(): Promise<UpdaterWindowRequest>;
  onStatus(listener: (status: UpdateStatus) => void): () => void;
  /** "Open now": the app opens, and the download carries on behind it. */
  skip(): Promise<void>;
}

export interface UpdaterWindowRequest {
  readonly locale: Locale;
  readonly theme: Theme;
  readonly appearance: AppearanceSettings;
  readonly status: UpdateStatus;
}

export const UpdaterWindowChannel = {
  request: 'updater-window:request',
  skip: 'updater-window:skip',
  /** Main to the updater window: the status changed. */
  status: 'updater-window:status',
} as const;
