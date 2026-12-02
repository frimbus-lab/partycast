// The default profile picture end to end (ADR 0011): odd picture files go through the
// main process's header check and the renderer's real decoder, and come out as the
// 512-pixel square the profile keeps. The files in e2e/fixtures/pictures were made once
// with Pillow 11.3: a 1 × 1 PNG; a 64 × 48 PNG whose top half is transparent; a 64 × 32
// JPEG, left half red and right half blue, with EXIF orientation 6 (turn a quarter
// clockwise); and a two-frame, 48 × 32 animated lossless WebP.

import { expect, type Page, test } from '@playwright/test';

import { pickFile, picturePath, removeProfile, temporaryProfile, withApp } from './support';

let profile: string;

test.beforeEach(async () => {
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await removeProfile(profile);
});

/** The default picture's size and the colours at two points, once it shows. */
function shownPicture(page: Page) {
  return page.getByRole('img', { name: 'Profile picture' }).evaluate(async (node) => {
    const image = node as HTMLImageElement;
    await image.decode();
    const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
    const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
    context.drawImage(image, 0, 0);
    const at = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data];
    return {
      size: [image.naturalWidth, image.naturalHeight],
      top: at(256, 64),
      bottom: at(256, 448),
    };
  });
}

test('crops odd picture files into the 512-pixel square the profile keeps', async () => {
  await withApp(profile, async (page, app) => {
    await expect(page.getByRole('heading', { name: 'Got an invitation?' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+Comma');
    const choose = page.getByRole('button', { name: 'Choose a picture…' });
    let previous: string | null = null;
    for (const name of ['one-pixel.png', 'alpha.png', 'animated.webp', 'exif-rotated.jpg']) {
      await pickFile(app, picturePath(name));
      await choose.click();
      const image = page.getByRole('img', { name: 'Profile picture' });
      await expect(image).not.toHaveAttribute('src', previous ?? '');
      previous = await image.getAttribute('src');
      expect((await shownPicture(page)).size, name).toEqual([512, 512]);
    }
    // Stood upright, the picture's left half (red) is on top.
    const { top, bottom } = await shownPicture(page);
    const red = ([r = 0, , b = 0]: number[]) => r > 200 && b < 80;
    const blue = ([r = 0, , b = 0]: number[]) => b > 200 && r < 80;
    expect([red(top), blue(bottom)], `${top} / ${bottom}`).toEqual([true, true]);
    // No problem was reported for any of them.
    await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
  });
});
