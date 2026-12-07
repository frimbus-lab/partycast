// Every state the page can be in, with words a person understands, in every browser.

import { expect, type Page, test } from '@playwright/test';
import type { FakeSetup, TokenAnswer } from './support';
import { answerTokens, CODE, fake, fakeLiveKit, granted, HOLD, refused, SHOW } from './support';

/** Opens the link and presses "Watch" as Ana, with these token answers and double. */
async function watch(
  page: Page,
  answers: readonly (TokenAnswer | typeof HOLD)[],
  setup?: FakeSetup,
) {
  await fakeLiveKit(page, setup);
  const tokens = await answerTokens(page, answers);
  await page.goto(`/watch#${CODE}`);
  await page.getByLabel('Your name').fill('Ana');
  await page.getByRole('button', { name: 'Watch' }).click();
  return tokens;
}

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const status = (page: Page) => page.getByRole('status');

test.describe('a link without a usable code', () => {
  for (const fragment of ['', '#', '#abc', `#${CODE}0`]) {
    test(`says it is incomplete: "${fragment}"`, async ({ page }) => {
      await page.goto(`/watch${fragment}`);
      await expect(heading(page)).toHaveText('This link is incomplete');
      await expect(page.getByLabel('Your name')).toBeHidden();
      await expect(page.getByRole('button')).toHaveCount(0);
    });
  }
});

test('a name the page cannot use is not sent', async ({ page }) => {
  const tokens = await answerTokens(page, []);
  await page.goto(`/watch#${CODE}`);
  await page.getByRole('button', { name: 'Watch' }).click();
  await expect(page.locator('#name-error')).toHaveText('Type a name to watch.');
  await expect(page.getByLabel('Your name')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('Your name').fill('a'.repeat(33));
  await page.getByRole('button', { name: 'Watch' }).click();
  await expect(page.locator('#name-error')).toHaveText('Use 32 characters at most.');
  expect(tokens.bodies).toEqual([]);
});

test('a name the server refuses can be changed', async ({ page }) => {
  const tokens = await watch(page, [refused(400, 'bad_request'), granted()]);
  await expect(page.locator('#name-error')).toHaveText(/^The server did not accept this name\./);
  await expect(page.getByLabel('Your name')).toBeFocused();
  await page.getByLabel('Your name').fill('Ana Clara');
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText(/^Watching/);
  expect(tokens.bodies).toEqual([
    { code: CODE, name: 'Ana' },
    { code: CODE, name: 'Ana Clara' },
  ]);
});

test('connecting says so until the token comes', async ({ page }) => {
  const tokens = await watch(page, [HOLD]);
  await expect(heading(page)).toHaveText('Connecting…');
  await expect(page.getByText('Getting the stream ready.')).toBeVisible();
  tokens.release();
  await expect(status(page)).toHaveText(/^Watching/);
});

const failures: [string, TokenAnswer, string, boolean][] = [
  ['unknown or ended', refused(404, 'not_found'), 'This link doesn’t work', false],
  ['full', refused(409, 'watch_full'), 'The stream is full', true],
  ['turned off', refused(403, 'feature_disabled'), 'Watching in a browser is turned off', false],
  ['limited', refused(429, 'rate_limited'), 'Too many attempts', true],
  ['failing', refused(500, 'internal'), 'Can’t reach the stream', true],
];

for (const [what, answer, title, retry] of failures) {
  test(`a link that is ${what} says so`, async ({ page }) => {
    await watch(page, [answer, granted()]);
    await expect(heading(page)).toHaveText(title);
    await expect(heading(page)).toBeFocused();
    await expect(status(page)).toHaveText(title);
    const again = page.getByRole('button', { name: 'Try again' });
    if (!retry) {
      await expect(again).toBeHidden();
      return;
    }
    await again.click();
    await expect(status(page)).toHaveText(/^Watching/);
  });
}

test('a room that cannot be reached says so', async ({ page }) => {
  await watch(page, [granted()], { fail: true });
  await expect(heading(page)).toHaveText('Can’t reach the stream');
});

test('the page waits for the picture, then shows it, then waits again', async ({ page }) => {
  await watch(page, [granted()], { picture: false });
  const waiting = `Connected. Waiting for ${SHOW.nickname}’s picture…`;
  await expect(status(page)).toHaveText(waiting);
  await expect(page.getByText(waiting, { exact: true }).first()).toBeVisible();
  await fake(page).emit({ type: 'picture', present: true });
  await expect(status(page)).toHaveText(`Watching ${SHOW.nickname}’s screen.`);
  await fake(page).emit({ type: 'picture', present: false });
  await expect(status(page)).toHaveText(waiting);
});

test('a dropped connection says it is reconnecting, then plays again', async ({ page }) => {
  await watch(page, [granted()]);
  await expect(status(page)).toHaveText(/^Watching/);
  await fake(page).emit({ type: 'reconnecting' });
  await expect(status(page)).toHaveText('The connection was lost. Reconnecting…');
  await fake(page).emit({ type: 'reconnected' });
  await expect(status(page)).toHaveText(/^Watching/);
});

test('a lost connection is restored with a new token', async ({ page }) => {
  const tokens = await watch(page, [granted()]);
  await expect(status(page)).toHaveText(/^Watching/);
  await fake(page).emit({ type: 'lost' });
  await expect(status(page)).toHaveText('The connection was lost. Reconnecting…');
  await expect(status(page)).toHaveText(/^Watching/);
  expect(tokens.bodies).toHaveLength(2);
  expect(await fake(page).connections()).toBe(2);
});

test('a connection that cannot be restored says so, and can be tried again', async ({ page }) => {
  await page.clock.install();
  const tokens = await watch(page, [granted(), refused(503, 'internal')]);
  await expect(status(page)).toHaveText(/^Watching/);
  await fake(page).emit({ type: 'lost' });
  await expect(status(page)).toHaveText('The connection was lost. Reconnecting…');
  // Each attempt waits longer than the one before; move the clock past each in turn.
  for (const attempt of [2, 3, 4, 5, 6]) {
    await page.clock.runFor(15_000);
    await expect.poll(() => tokens.bodies.length).toBe(attempt);
  }
  await expect(heading(page)).toHaveText('The connection was lost');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('a link that ends while watching says the stream ended', async ({ page }) => {
  await watch(page, [granted()]);
  await expect(status(page)).toHaveText(/^Watching/);
  await fake(page).emit({ type: 'ended' });
  await expect(heading(page)).toHaveText('The stream has ended');
  await expect(page.getByText(`${SHOW.nickname} stopped sharing`)).toBeVisible();
  await expect(page.getByRole('button')).toHaveCount(0);
});

test('sound the browser holds back can be turned on', async ({ page }) => {
  await watch(page, [granted()], { soundBlocked: true });
  const sound = page.getByRole('button', { name: 'Turn on sound' });
  await sound.click();
  await expect(sound).toBeHidden();
  expect(await fake(page).soundStarted()).toBe(true);
});

test.describe('in Brazilian Portuguese', () => {
  test.use({ locale: 'pt-BR' });

  test('the page speaks Portuguese from opening to the end', async ({ page }) => {
    await fakeLiveKit(page);
    await answerTokens(page, [granted()]);
    await page.goto(`/watch#${CODE}`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
    await page.getByLabel('Seu nome').fill('Ana');
    await page.getByRole('button', { name: 'Assistir' }).click();
    await expect(status(page)).toHaveText(`Assistindo à tela de ${SHOW.nickname}.`);
    await fake(page).emit({ type: 'ended' });
    await expect(heading(page)).toHaveText('A transmissão terminou');
  });
});

for (const [scheme, background] of [
  ['dark', 'rgb(18, 15, 25)'],
  ['light', 'rgb(227, 221, 239)'],
] as const) {
  test.describe(`with a ${scheme} colour scheme`, () => {
    test.use({ colorScheme: scheme });

    test('the page uses PartyCast’s colours', async ({ page }) => {
      await page.goto(`/watch#${CODE}`);
      const color = await page.evaluate(
        () => getComputedStyle(document.documentElement).backgroundColor,
      );
      expect(color).toBe(background);
    });
  });
}
