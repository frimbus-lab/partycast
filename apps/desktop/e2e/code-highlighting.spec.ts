// Code blocks are coloured in a worker with a deadline, so hostile code cannot freeze the
// app: highlight.js takes seconds on some crafted input (markdown links such as `[](`
// repeated grow cubically). Members post such blocks; the app must stay responsive,
// show them plain, and still colour ordinary code, all under the production CSP.

import { expect, type Page, test } from '@playwright/test';

import { type CommunityServer, startCommunityServer } from './community-server';
import { removeProfile, temporaryProfile, withApp } from './support';

let server: CommunityServer;
let profile: string;

test.beforeEach(async () => {
  server = await startCommunityServer();
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await server.close();
  await removeProfile(profile);
});

/** Repeated up to the longest message the server accepts, less the fences. */
const fill = (fragment: string) => fragment.repeat(4000).slice(0, 3980);
const HOSTILE = ['[](', '![](', '[](a ', '[[]('].map(
  (fragment) => `\`\`\`md\n${fill(fragment)}\n\`\`\``,
);
const SLOW_JAVA = `\`\`\`java\n${fill('a$')}\n\`\`\``;
const ORDINARY = '```ts\nconst answer: number = 42; // ok\n```';

/** The longest gap between timer ticks on the renderer's main thread, from now on. */
function watchMainThread(page: Page): Promise<() => Promise<number>> {
  return page
    .evaluate(() => {
      const probe = { longest: 0, last: performance.now() };
      Object.assign(window, { mainThreadProbe: probe });
      setInterval(() => {
        const now = performance.now();
        probe.longest = Math.max(probe.longest, now - probe.last);
        probe.last = now;
      }, 10);
    })
    .then(
      () => () =>
        page.evaluate(
          () =>
            (window as unknown as { mainThreadProbe: { longest: number } }).mainThreadProbe.longest,
        ),
    );
}

function post(id: number, content: string): void {
  server.push({
    type: 'messageCreated',
    message: {
      id,
      channelId: 4,
      authorId: 2,
      content,
      createdAt: 1_768_500_000 + id,
      mentions: [],
      reactions: [],
    },
  });
}

/** Brings message `id`'s code block into view and waits for it to settle. */
async function settled(page: Page, id: number, status: 'plain' | 'done' | RegExp) {
  const block = page.locator(`[data-key="message-${id}"] pre`);
  await block.scrollIntoViewIfNeeded();
  await expect(block).toHaveAttribute('data-highlight', status, { timeout: 15_000 });
  return block;
}

test('keeps the app responsive and hostile code plain, while ordinary code is coloured', async () => {
  const link = server.link().replace(/^http:/, 'partycast:');
  await withApp(
    profile,
    async (page) => {
      await page.getByLabel('Your nickname').fill('Ana');
      await page.getByRole('button', { name: 'Join server' }).click();
      await page.getByRole('button', { name: /^off-topic/ }).click();
      await expect(page.getByText('Welcome to #off-topic')).toBeVisible();
      for (const [index, content] of [...HOSTILE, SLOW_JAVA, ORDINARY].entries()) {
        post(100 + index, content);
      }
      // Watched from once the messages show, plain: rendering 24,000 characters pauses the
      // main thread by itself, for over a second on a busy machine. Colouring a hostile
      // block on it would pause it for 1 to 5 seconds while the blocks settle.
      await expect(page.locator('[data-key="message-105"] pre')).toBeAttached();
      const longestPause = await watchMainThread(page);
      for (const id of [100, 101, 102, 103]) {
        const block = await settled(page, id, 'plain');
        await expect(block.locator('span')).toHaveCount(0);
      }
      await settled(page, 104, /^(plain|done)$/);
      const ordinary = await settled(page, 105, 'done');
      await expect(ordinary.locator('.hljs-keyword').first()).toHaveText('const');
      expect(await longestPause()).toBeLessThan(1000);
    },
    [link],
  );
});
