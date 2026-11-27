// Themes and fonts end to end (ADR 0011): picking a theme and tweaking it outlives a
// restart; theme files are imported with contrast warnings or refused with errors;
// fonts are checked, kept and served on the app's own scheme, and the CSP keeps
// fonts off the network. Native file dialogs are answered by the test.

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { removeProfile, temporaryProfile, withApp } from './support';

let profile: string;

test.beforeEach(async () => {
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await removeProfile(profile);
});

/** Answers the next open-file dialogs with `path`. */
function pickFile(app: ElectronApplication, path: string) {
  return app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as typeof dialog.showOpenDialog;
  }, path);
}

async function openAppearance(page: Page) {
  await expect(page.getByRole('heading', { name: 'Got an invitation?' })).toBeVisible();
  await page.keyboard.press('Control+Comma');
  await page.getByRole('tab', { name: 'Appearance' }).click();
}

const rootColor = (page: Page, name: string) =>
  page.evaluate((name) => document.documentElement.style.getPropertyValue(name), name);

test('keeps the theme and tweaks the person picked across a restart', async () => {
  await withApp(profile, async (page) => {
    await openAppearance(page);
    await page.getByText('Nord', { exact: true }).click();
    await expect.poll(() => rootColor(page, '--color-night')).toBe('#242933');
    await page.getByLabel('Accent colour').fill('#3366ff');
    await page.getByLabel('Density').selectOption('compact');
    await expect.poll(() => rootColor(page, '--color-accent')).toBe('#3366ff');
    // Both changes are stored before the app closes.
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.density))
      .toBe('compact');
  });
  await withApp(profile, async (page) => {
    await expect(page.getByRole('heading', { name: 'Got an invitation?' })).toBeVisible();
    expect(await rootColor(page, '--color-night')).toBe('#242933');
    expect(await rootColor(page, '--color-accent')).toBe('#3366ff');
    expect(await page.evaluate(() => document.documentElement.dataset.density)).toBe('compact');
  });
});

test('imports a theme file with contrast warnings, and refuses a malformed one', async () => {
  const weak = join(profile, 'weak.json');
  const broken = join(profile, 'broken.json');
  const theme = { format: 1, id: 'weak', name: 'Weak Contrast', scheme: 'light' };
  await writeFile(weak, JSON.stringify({ ...theme, colors: { text: { muted: '#dddddd' } } }));
  await writeFile(broken, JSON.stringify({ ...theme, colors: { text: { normal: 'url(x)' } } }));
  await withApp(profile, async (page, app) => {
    await openAppearance(page);
    await pickFile(app, weak);
    await page.getByRole('button', { name: 'Import a theme…' }).click();
    await expect(page.getByText('Imported Weak Contrast.')).toBeVisible();
    await expect(page.getByText(/^text\.muted on background\.main: /)).toBeVisible();
    await page.getByText('Weak Contrast', { exact: true }).click();
    await expect.poll(() => rootColor(page, '--color-ink-muted')).toBe('#dddddd');
    await pickFile(app, broken);
    await page.getByRole('button', { name: 'Import a theme…' }).click();
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('colors.text.normal');
  });
});

/** A real font: the bundled Figtree, as a person might add a font file. */
const FIGTREE = join(
  import.meta.dirname,
  '../node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2',
);

/** Loads `url` as a font face in the renderer, noting any CSP directive it violates. */
function loadFont(page: Page, url: string) {
  return page.evaluate(async (url) => {
    let directive = '';
    document.addEventListener('securitypolicyviolation', (event) => {
      directive = event.effectiveDirective;
    });
    const outcome = await new FontFace('Probe', `url("${url}")`).load().then(
      () => 'loaded',
      () => 'failed',
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    return { outcome, directive };
  }, url);
}

test('adds a font from a file, serves it on the app scheme, and loads none from the network', async () => {
  const notFont = join(profile, 'notes.ttf');
  await writeFile(notFont, 'not a font');
  await withApp(profile, async (page, app) => {
    await openAppearance(page);
    await pickFile(app, notFont);
    await page.getByRole('button', { name: 'Add a font…' }).click();
    await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(
      'That file is not a WOFF2, TrueType or OpenType font.',
    );
    await pickFile(app, FIGTREE);
    await page.getByRole('button', { name: 'Add a font…' }).click();
    // The file's own family name: this build of Figtree names its default instance Light.
    await expect(
      page.getByRole('button', { name: 'Remove Figtree Light', exact: true }),
    ).toBeVisible();
    const [font] = await page.evaluate(() => window.partycast.fonts.list());
    expect(await loadFont(page, `app://fonts/${font?.id}.woff2`)).toEqual({
      outcome: 'loaded',
      directive: '',
    });
    expect((await loadFont(page, `app://fonts/${'0'.repeat(64)}.woff2`)).outcome).toBe('failed');
    expect(await loadFont(page, 'https://example.com/font.woff2')).toEqual({
      outcome: 'failed',
      directive: 'font-src',
    });
    await page.getByLabel('Text font').selectOption({ label: 'Figtree Light' });
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.body).fontFamily))
      .toMatch(/^"?pcfont-/);
  });
});
