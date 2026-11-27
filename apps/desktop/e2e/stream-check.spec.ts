import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { _electron as electron, expect, test } from '@playwright/test';

import { nextPicker, shareFirstScreen, steadySources } from './picker';

// macOS requires a Screen Recording grant that CI machines cannot give.
test.skip(process.platform === 'darwin', 'screen capture needs a manual permission grant');

test('encodes a screen capture as H.264 and reports live statistics', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'partycast-e2e-'));
  const main = join(import.meta.dirname, '../out/main/index.js');
  const app = await electron.launch({ args: [main, `--user-data-dir=${userData}`] });
  try {
    const page = await app.firstWindow();
    await steadySources(app);
    // The Phase 0 check lives on a developer-only route, outside the app's own screens.
    await page.evaluate(() => {
      window.location.hash = '#/dev/stream-check';
    });
    // Like a screen share, the check captures what is chosen in the share picker.
    const picker = nextPicker(app);
    await page.getByRole('button', { name: 'Start' }).click();
    await shareFirstScreen(await picker);
    const stats = page.locator('.stats');
    await expect(stats).toContainText('H264', { timeout: 15_000 });
    await expect(stats).toContainText(/Frame rate\s*[1-9]\d* fps/, { timeout: 15_000 });
    await page.getByRole('button', { name: 'Stop' }).click();
  } finally {
    await app.close();
    await rm(userData, { recursive: true, force: true });
  }
});
