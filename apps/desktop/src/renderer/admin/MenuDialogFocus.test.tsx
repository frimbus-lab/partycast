// Focus after a dialog opened from a member's menu in Server settings → Members closes
// (issue #70): it lands inside the settings, on a control that still exists, and no
// tooltip takes the next Escape, which closes the settings.

import type { Device } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { type Answer, connectChat, ME, type Request, settle } from '../test-support/chat';
import { chooseFor, MEMBERS, NOON, openSettings, settingsApi } from '../test-support/settings';

/** Carla's devices, which a revoke removes; everything else the settings ask succeeds. */
function api(devices: Device[]) {
  const settings = settingsApi({ invitations: [], audit: [] });
  return (request: Request): Answer | undefined => {
    if (request.path === '/members/3/devices') {
      return { status: 200, body: devices };
    }
    if (request.path === '/recovery-links' || /^\/members\/\d+\/devices$/.test(request.path)) {
      return { status: 200, body: [] };
    }
    if (request.method === 'DELETE' && request.path.startsWith('/members/3')) {
      devices.splice(0, 1);
      return { status: 204 };
    }
    if (request.method === 'POST' && request.path === '/bans') {
      return {
        status: 201,
        body: build('Ban', { id: 9, memberId: 3, nickname: 'Carla', bannedAt: NOON, bannedBy: 1 }),
      };
    }
    return settings(request);
  };
}

/** Ana, the owner, in Server settings → Members, Carla's devices and phrase on offer. */
async function members() {
  const devices = ['Laptop', 'Phone'].map((label, index) =>
    build('Device', { id: index + 1, label, enrolledVia: 'join', addedAt: NOON, lastSeenAt: NOON }),
  );
  const offered = { devices: true, recovery: true };
  const connected = await connectChat({
    me: ME,
    members: MEMBERS,
    offered,
    recoveryLinks: true,
    answer: api(devices),
  });
  const settings = openSettings('Server settings', 'Members');
  await settle();
  return { ...connected, settings };
}

const pressEscape = () =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

/** Focus is on `element`, no tooltip shows, and Escape then closes the settings. */
function escapeClosesSettings(settings: HTMLElement, element: HTMLElement) {
  expect(document.activeElement).toBe(element);
  expect(settings.contains(element)).toBe(true);
  expect(screen.queryByRole('tooltip')).toBeNull();
  pressEscape();
  expect(screen.queryByRole('dialog', { name: 'Server settings' })).toBeNull();
}

const carlasMenu = (settings: HTMLElement) =>
  within(settings).getByRole('button', { name: 'Options for Carla' });

describe('focus after a dialog from a member’s menu closes', () => {
  it.each([
    ['Devices of Carla', 'dialog', 'Carla’s devices'],
    ['Create a recovery link for Carla', 'dialog', 'Recovery link for Carla'],
    ['Remove Carla’s recovery phrase', 'alertdialog', 'Remove Carla’s recovery phrase?'],
    ['Kick Carla', 'alertdialog', 'Kick Carla?'],
    ['Ban Carla', 'alertdialog', 'Ban Carla?'],
  ] as const)('“%s” closed with Escape returns to Carla’s ⋯', async (item, role, name) => {
    const { settings } = await members();
    chooseFor(settings, 'Carla', item);
    await settle();
    expect(screen.getByRole(role, { name })).toBeDefined();
    pressEscape();
    expect(screen.queryByRole(role, { name })).toBeNull();
    escapeClosesSettings(settings, carlasMenu(settings));
  });

  it('returns to Carla’s ⋯ when her menu closes with Escape', async () => {
    const { settings } = await members();
    fireEvent.click(carlasMenu(settings));
    pressEscape();
    expect(screen.queryByRole('menu')).toBeNull();
    escapeClosesSettings(settings, carlasMenu(settings));
  });

  it('returns to Carla’s ⋯ once her phrase is removed', async () => {
    const { settings } = await members();
    chooseFor(settings, 'Carla', 'Remove Carla’s recovery phrase');
    fireEvent.click(screen.getByRole('button', { name: 'Remove phrase' }));
    await settle();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    escapeClosesSettings(settings, carlasMenu(settings));
  });

  it.each(['Kick', 'Ban'])('moves to the Members tab once Carla is gone: %s', async (removal) => {
    const { settings, push } = await members();
    chooseFor(settings, 'Carla', `${removal} Carla`);
    fireEvent.click(screen.getByRole('button', { name: removal }));
    await settle();
    await push({ type: 'memberRemoved', memberId: 3 });
    expect(within(settings).queryByRole('button', { name: 'Options for Carla' })).toBeNull();
    escapeClosesSettings(settings, within(settings).getByRole('tab', { name: 'Members' }));
  });

  it('stays in the settings when someone else removes Carla while Ana is asked', async () => {
    const { settings, push } = await members();
    chooseFor(settings, 'Carla', 'Kick Carla');
    await push({ type: 'memberRemoved', memberId: 3 });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const focused = document.activeElement as HTMLElement;
    expect(focused.tagName).toBe('BUTTON');
    escapeClosesSettings(settings, focused);
  });

  it('moves to Done once a revoked device’s row is gone, then Escape closes both', async () => {
    const { settings } = await members();
    chooseFor(settings, 'Carla', 'Devices of Carla');
    const dialog = screen.getByRole('dialog', { name: 'Carla’s devices' });
    await settle();
    // A click focuses the button in Chromium, not in jsdom.
    const revoke = within(dialog).getByRole('button', { name: 'Revoke Laptop of Carla' });
    act(() => revoke.focus());
    fireEvent.click(revoke);
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    await settle();
    await waitFor(() => expect(within(dialog).getAllByRole('listitem')).toHaveLength(1));
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Done' }));
    pressEscape();
    expect(screen.queryByRole('dialog', { name: 'Carla’s devices' })).toBeNull();
    escapeClosesSettings(settings, carlasMenu(settings));
  });
});
