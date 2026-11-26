// Steps of the chat e2e about where the message list scrolls: opening at the first
// unread message, following new messages at the bottom, and browsing history.

import { expect, type Locator, type Page, test } from '@playwright/test';

export const messages = (page: Page) => page.getByRole('region', { name: /^Messages in #/ });

/** The channel's button in the sidebar. */
export const channelButton = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Text channels' }).getByRole('button', {
    name: new RegExp(`^${name}`),
  });

/** How far below the top of the message list `row` starts, in pixels. */
async function offsetFromTop(page: Page, row: Locator): Promise<number> {
  const list = await messages(page).boundingBox();
  const box = await row.boundingBox();
  return (box?.y ?? 0) - (list?.y ?? 0);
}

/** With unread messages, the channel opens at the divider, and marks only what is seen read. */
export async function opensAtUnread(member: Page): Promise<void> {
  await test.step('opens a channel with unread messages at the divider', async () => {
    const divider = messages(member).locator('[data-key="unread"]');
    await expect(divider).toBeInViewport();
    expect(await offsetFromTop(member, divider)).toBeLessThan(120);
    await expect(messages(member).getByText('the original message')).toBeInViewport();
    await expect(messages(member).getByText('a reply to the original')).toHaveCount(0);
    // Only what reached the viewport was marked read: the channel is still unread.
    await member.waitForTimeout(1_500);
    await expect(channelButton(member, 'general')).toHaveAccessibleName('general, unread');
  });
}

/** A message from `owner` in #general, sent from the composer. */
async function say(owner: Page, text: string): Promise<void> {
  const composer = owner.getByRole('textbox', { name: 'Message #general' });
  await composer.fill(text);
  await composer.press('Enter');
}

/**
 * At the bottom the view follows new messages; scrolled up it stays put and counts them;
 * the "jump to present" button returns to the bottom and follows again.
 */
export async function followsAndBrowses(owner: Page, member: Page): Promise<void> {
  await test.step('follows new messages at the bottom', async () => {
    await member.getByRole('button', { name: 'Jump to present' }).click();
    await expect(messages(member).getByText('a reply to the original')).toBeInViewport();
    await say(owner, 'arrives while following');
    await expect(messages(member).getByText('arrives while following')).toBeInViewport();
    await expect(channelButton(member, 'general')).toHaveAccessibleName('general');
  });
  await test.step('stays put when scrolled up, counting what arrives', async () => {
    await messages(member).hover();
    await member.mouse.wheel(0, -1_500);
    const jump = member.getByRole('button', { name: /^Jump to present/ });
    await expect(jump).toBeVisible();
    await say(owner, 'arrives while browsing');
    const browsing = messages(member).getByText('arrives while browsing');
    await expect(browsing).toHaveCount(1);
    await expect(browsing).not.toBeInViewport();
    await expect(jump).toHaveAccessibleName('Jump to present, 1 new message');
  });
  await test.step('jumps back to the bottom and follows again', async () => {
    await member.getByRole('button', { name: /^Jump to present/ }).click();
    await expect(messages(member).getByText('arrives while browsing')).toBeInViewport();
    await expect(member.getByRole('button', { name: /^Jump to present/ })).toBeHidden();
    await say(owner, 'arrives after jumping back');
    await expect(messages(member).getByText('arrives after jumping back')).toBeInViewport();
  });
}

/** With nothing unread, the channel opens at the bottom; scrolling up loads older history. */
export async function opensAtBottomAndLoadsOlder(member: Page): Promise<void> {
  await test.step('opens a read channel at the bottom, and loads older history at the top', async () => {
    await channelButton(member, 'random').click();
    // Leaving sent the last read mark; wait for the server to confirm it.
    await expect(channelButton(member, 'general')).toHaveAccessibleName('general');
    await channelButton(member, 'general').click();
    await expect(messages(member).getByText('arrives after jumping back')).toBeInViewport();
    await expect(messages(member).locator('[data-key="unread"]')).toHaveCount(0);
    await expect(messages(member).getByText('history 1.2', { exact: true })).toHaveCount(0);
    await expect(async () => {
      await messages(member).hover();
      await member.mouse.wheel(0, -5_000);
      await expect(member.getByText('This is the start of #general.')).toBeVisible({
        timeout: 1_000,
      });
    }).toPass();
    await expect(messages(member).getByText('history 1.2', { exact: true })).toHaveCount(1);
  });
}
