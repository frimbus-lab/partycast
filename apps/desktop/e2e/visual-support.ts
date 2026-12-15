// Shared by the visual suites: the fixed rendering, the two scenarios every suite renders
// (PartyCast Classic, the default, in English, and PartyCast Light in Portuguese), and
// screenshots named for them. Colours and the length of the text vary independently, so
// each theme and each language is rendered once, not every pair of them.
// CONTRIBUTING.md says how baselines are made.

import { execFileSync } from 'node:child_process';

import { expect, type Page } from '@playwright/test';

import { DEFAULT_APPEARANCE } from '../src/shared/settings';

export const SEED = new Uint8Array(32).fill(7);

/**
 * Fixed rendering: one device pixel per CSS pixel and no LCD subpixel text. No keyring,
 * as on CI, so the unencrypted-identity banner shows on every machine.
 */
export const RENDERING = [
  '--force-device-scale-factor=1',
  '--disable-lcd-text',
  '--password-store=basic',
];

export interface VisualScenario {
  readonly theme: 'classic' | 'light';
  readonly locale: 'en' | 'pt-BR';
}

export const scenarios = [
  { theme: 'classic', locale: 'en' },
  { theme: 'light', locale: 'pt-BR' },
] as const satisfies readonly VisualScenario[];

/**
 * The baselines show emoji from the system's colour emoji font, as the app does (see
 * `--font-emoji` in tokens.css): on Linux, Noto Color Emoji. Without it, Chromium would
 * draw other glyphs and every chat baseline would differ, so the suite says so first.
 */
export function requireEmojiFont(): void {
  const family = execFileSync('fc-match', ['-f', '%{family}', 'emoji'], { encoding: 'utf8' });
  expect(
    family,
    'install Noto Color Emoji (fonts-noto-color-emoji) to compare baselines',
  ).toContain('Noto Color Emoji');
}

/** Applies the scenario's theme (PartyCast Classic or Light) and language through the settings. */
export async function applyScenario(page: Page, { theme, locale }: VisualScenario): Promise<void> {
  const appearance = { ...DEFAULT_APPEARANCE, theme: `partycast-${theme}` };
  await page.evaluate((update) => window.partycast.settings.change(update), { appearance, locale });
  await page.reload();
}

/**
 * A screenshot named for the scenario, with the origin (whose port varies) masked, and any
 * other selectors in `mask`. The pointer rests in a corner first, unless the scenario
 * shows a hover.
 */
export function screenshotter(page: Page, scenario?: VisualScenario) {
  const suffix = scenario ? `-${scenario.theme}-${scenario.locale}` : '';
  return async (name: string, options: { hover?: boolean; mask?: readonly string[] } = {}) => {
    if (!options.hover) {
      await page.mouse.move(0, 0);
    }
    const masked = ['.origin', ...(options.mask ?? [])];
    await expect(page).toHaveScreenshot(`${name}${suffix}.png`, {
      mask: masked.map((selector) => page.locator(selector)),
      maskColor: '#8a80a8',
    });
  };
}
