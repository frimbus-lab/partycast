// What the secure window needs from the app (`secure-window.ts`): where the built page is,
// whether this is a packaged build, and the app's look and language to draw in.

import { join } from 'node:path';

import { app } from 'electron';

import type { Locale } from '../../shared/locale';
import type { Appearance } from '../appearance-electron';
import { appIconPath } from '../main-window';
import type { SettingsStore } from '../settings/store';
import type { SecureWindowOptions } from './secure-window';

export function phraseWindowOptions(options: {
  readonly settings: Pick<SettingsStore, 'get'>;
  readonly appearance: Pick<Appearance, 'theme'>;
  readonly locale: () => Locale;
  /** The dev server the renderer loads from, in development only. */
  readonly devServer: string | undefined;
}): SecureWindowOptions {
  const { settings, appearance, locale } = options;
  return {
    rendererDir: join(import.meta.dirname, '../renderer'),
    devServer: options.devServer,
    packaged: app.isPackaged,
    iconPath: process.platform === 'linux' ? appIconPath() : undefined,
    look: () => {
      const chosen = settings.get().appearance;
      return { locale: locale(), theme: appearance.theme(chosen), appearance: chosen };
    },
  };
}
