/// <reference types="vite/client" />
// The built-in theme files (apps/desktop/themes/*.json), bundled as data. The main
// process checks each before offering it (main/themes/builtins.ts); PartyCast Dark and
// Light are complete, so they serve as the base other themes of their scheme resolve
// against.

import type { Scheme, Theme } from './theme';

export const BUILT_IN_FILES: Readonly<Record<string, unknown>> = import.meta.glob<unknown>(
  '../../../themes/*.json',
  { eager: true, import: 'default' },
);

function fileTheme(id: string): Theme {
  const entry = Object.entries(BUILT_IN_FILES).find(([path]) => path.endsWith(`/${id}.json`));
  const { $schema: _, ...theme } = (entry?.[1] ?? {}) as Theme & { $schema?: string };
  return theme;
}

/** The base theme of each scheme, as its file has it. */
export const BASE_THEMES: Readonly<Record<Scheme, Theme>> = {
  dark: fileTheme('partycast-dark'),
  light: fileTheme('partycast-light'),
};
