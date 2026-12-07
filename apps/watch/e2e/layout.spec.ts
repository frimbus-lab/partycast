// The page on a phone held either way, in every browser.

import { expect, test } from '@playwright/test';

import { answerTokens, CODE, fakeLiveKit, granted } from './support';

for (const [orientation, viewport] of [
  ['upright', { width: 390, height: 844 }],
  ['on its side', { width: 844, height: 390 }],
] as const) {
  test.describe(`a phone ${orientation}`, () => {
    test.use({ viewport, hasTouch: true });

    test('fits the form and the stage without scrolling sideways', async ({ page }) => {
      await fakeLiveKit(page);
      await answerTokens(page, [granted()]);
      await page.goto(`/watch#${CODE}`);
      const name = page.getByLabel('Your name');
      await expect(name).toBeInViewport();
      await name.fill('Ana');
      await page.getByRole('button', { name: 'Watch' }).click();
      await expect(page.getByRole('status')).toHaveText(/^Watching/);
      for (const control of [
        page.getByRole('button', { name: 'Mute' }),
        page.getByRole('slider', { name: 'Volume' }),
        page.locator('video'),
      ]) {
        await expect(control).toBeInViewport();
      }
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
}
