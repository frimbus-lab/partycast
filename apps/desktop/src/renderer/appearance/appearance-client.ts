// The themes and custom fonts as the renderer shows them: loaded from the main process,
// and loaded again whenever it says either changed, in any window.

import type { DesktopApi } from '../../shared/api';
import type { CustomFont } from '../../shared/fonts';
import type { ThemeSummary } from '../../shared/themes/theme';
import { Listeners } from '../app/listeners';

export interface Library {
  readonly themes: readonly ThemeSummary[];
  readonly fonts: readonly CustomFont[];
}

export class AppearanceClient {
  private readonly listeners = new Listeners();
  private following = false;

  constructor(
    private readonly bridge: Pick<DesktopApi, 'themes' | 'fonts'>,
    private library: Library = { themes: [], fonts: [] },
  ) {}

  readonly get = (): Library => this.library;

  readonly subscribe = this.listeners.add;

  /** Loads both lists, and follows every change from then on. */
  async load(): Promise<void> {
    if (!this.following) {
      this.following = true;
      const reload = () => {
        this.load().catch((error: unknown) => console.error('Could not reload the themes', error));
      };
      this.bridge.themes.onChange(reload);
      this.bridge.fonts.onChange(reload);
    }
    const [themes, fonts] = await Promise.all([
      this.bridge.themes.list(),
      this.bridge.fonts.list(),
    ]);
    this.library = { themes, fonts };
    this.listeners.emit();
  }
}
