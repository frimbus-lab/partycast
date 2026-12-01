// Voice & Video end to end, with Chromium's fake capture devices: the settings ask for
// the microphone and camera when opened, list the devices, and remember the chosen one
// across a restart; a remembered device that is gone stays chosen, with a note.

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, type Page, test } from '@playwright/test';

import { DEFAULT_SETTINGS, SETTINGS_VERSION } from '../src/shared/settings';
import { removeProfile, temporaryProfile, withApp } from './support';

/** Fake microphones and cameras instead of the machine's, and no permission prompt. */
const FAKE_DEVICES = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];

let profile: string;

test.beforeEach(async () => {
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await removeProfile(profile);
});

async function openVoice(page: Page) {
  await expect(page.getByRole('heading', { name: 'Got an invitation?' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+Comma');
  await page.getByRole('tab', { name: 'Voice & Video' }).click();
}

test('remembers the chosen microphone across a restart', async () => {
  const chosen = await withApp(
    profile,
    async (page) => {
      await openVoice(page);
      const microphone = page.getByRole('combobox', { name: 'Microphone' });
      await expect(microphone.locator('option')).not.toHaveCount(1);
      const label = (await microphone.locator('option').nth(1).textContent()) ?? '';
      await microphone.selectOption({ index: 1 });
      await expect
        .poll(
          async () =>
            (await page.evaluate(() => window.partycast.settings.get())).devices.microphone?.label,
        )
        .toBe(label);
      return label;
    },
    FAKE_DEVICES,
  );
  const stored = JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8'));
  expect(stored.devices.microphone.label).toBe(chosen);
  await withApp(
    profile,
    async (page) => {
      await openVoice(page);
      await expect(
        page.getByRole('combobox', { name: 'Microphone' }).locator('option:checked'),
      ).toHaveText(chosen);
    },
    FAKE_DEVICES,
  );
});

test('keeps a camera that is gone chosen, and uses the system default meanwhile', async () => {
  const devices = { ...DEFAULT_SETTINGS.devices, camera: { id: 'gone', label: 'Old Webcam' } };
  const settings = { version: SETTINGS_VERSION, ...DEFAULT_SETTINGS, locale: 'en', devices };
  await writeFile(join(profile, 'settings.json'), JSON.stringify(settings), { mode: 0o600 });
  await withApp(
    profile,
    async (page) => {
      await openVoice(page);
      await expect(
        page.getByRole('combobox', { name: 'Camera' }).locator('option:checked'),
      ).toHaveText('Old Webcam (not connected)');
      await expect(
        page.getByText(
          'Old Webcam is not connected, so PartyCast uses the system default until it is.',
        ),
      ).toBeVisible();
    },
    FAKE_DEVICES,
  );
});
