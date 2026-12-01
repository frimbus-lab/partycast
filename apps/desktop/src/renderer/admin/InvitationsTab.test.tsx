import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type Answer, connectChat, type Request, settle } from '../test-support/chat';
import { ORIGIN } from '../test-support/render';
import {
  connectSettings,
  invitation,
  MEMBERS,
  NOON,
  openSettings,
  settingsApi,
} from '../test-support/settings';

beforeEach(() => {
  vi.stubEnv('TZ', 'UTC');
});

async function invitationsTab(server = { invitations: [invitation(1)], audit: [] }) {
  const chat = await connectSettings(server);
  const dialog = openSettings();
  fireEvent.click(within(dialog).getByRole('tab', { name: 'Invitations' }));
  await settle();
  return { ...chat, dialog };
}

/** Presses an invitation's Revoke button, which takes focus as a pointer press would. */
function revoke(dialog: HTMLElement, label: RegExp) {
  const button = within(dialog).getByRole('button', { name: label });
  button.focus();
  fireEvent.click(button);
  return screen.getByRole('alertdialog');
}

describe('the invitations tab', () => {
  it('lists usable invitations with their uses, expiry and creator', async () => {
    const { createdBy: _, ...fromHost } = invitation(1, { role: 'moderator', uses: 2 });
    const limited = invitation(2, { maxUses: 5, expiresAt: NOON + 86_400 });
    const { dialog } = await invitationsTab({ invitations: [limited, fromHost], audit: [] });
    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual([
      'MemberUses: 1 of 5 · Expires Jan 16, 2026, 12:00 PM · Created by AnaRevoke',
      'ModeratorUses: 2, no limit · Never expires · Created on the host’s command lineRevoke',
    ]);
  });

  it('names a creator who has left by the nickname the server kept', async () => {
    const left = invitation(3, { createdBy: 30, creatorNickname: 'Gone Admin' });
    const { dialog } = await invitationsTab({ invitations: [left], audit: [] });
    expect(within(dialog).getByRole('listitem').textContent).toContain('Created by Gone Admin');
  });

  it('asks before revoking, then focuses the next invitation', async () => {
    const two = { invitations: [invitation(2), invitation(1, { role: 'moderator' })], audit: [] };
    const { api, dialog } = await invitationsTab(two);
    const question = revoke(dialog, /^Revoke the Member invitation/);
    expect(question.getAttribute('aria-label')).toBe('Revoke this Member invitation?');
    expect(document.activeElement).toBe(within(question).getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect([screen.queryByRole('alertdialog'), screen.getByRole('dialog')]).toEqual([null, dialog]);
    fireEvent.click(
      within(revoke(dialog, /^Revoke the Member/)).getByRole('button', { name: 'Revoke' }),
    );
    await settle();
    expect(api.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1);
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(1);
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Revoke the Moderator/);
  });

  it('drops an invitation already revoked elsewhere, focusing the list’s heading', async () => {
    const server = { invitations: [invitation(1)], audit: [] };
    const { dialog } = await invitationsTab(server);
    const question = revoke(dialog, /^Revoke the Member/);
    server.invitations = [];
    fireEvent.click(within(question).getByRole('button', { name: 'Revoke' }));
    await settle();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(within(dialog).getByText('No invitations are active.')).toBeDefined();
    expect(within(dialog).getByText('Create one above to bring people in.')).toBeDefined();
    expect(document.activeElement?.textContent).toBe('Active invitations');
  });

  it('keeps asking, with the reason, when the server refuses', async () => {
    const refuse = (request: Request): Answer | undefined =>
      request.method === 'DELETE'
        ? { status: 403, body: { error: 'forbidden', message: '' } }
        : settingsApi({ invitations: [invitation(1)], audit: [] })(request);
    await connectChat({ members: MEMBERS, answer: refuse });
    const dialog = openSettings();
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Invitations' }));
    await settle();
    const question = revoke(dialog, /^Revoke the Member/);
    fireEvent.click(within(question).getByRole('button', { name: 'Revoke' }));
    await settle();
    expect(within(question).getByRole('alert').textContent).toBe(
      'The invitation was not revoked. Your role on this server does not allow that.',
    );
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(1);
  });

  it('creates an invitation, shows its link once and lists it', async () => {
    const { dialog } = await invitationsTab({ invitations: [], audit: [] });
    expect(within(dialog).getByText('No invitations are active.')).toBeDefined();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create link' }));
    await settle();
    const link = within(dialog).getByRole('textbox', { name: 'Invitation link' });
    expect((link as HTMLInputElement).value).toBe(`${ORIGIN}/i/new9#pc1-x`);
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(1);
  });

  it('stays open, on this tab, while an invitation is being created', async () => {
    let answer: (value: Answer) => void = () => undefined;
    const api = settingsApi({ invitations: [], audit: [] });
    const held = (request: Request) =>
      request.method === 'POST'
        ? new Promise<Answer>((resolve) => (answer = resolve))
        : api(request);
    await connectChat({ members: MEMBERS, answer: held });
    const dialog = openSettings();
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Invitations' }));
    await settle();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create link' }));
    await settle();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Members' }));
    expect(within(dialog).getByRole('tab', { selected: true }).textContent).toBe('Invitations');
    expect(within(dialog).getByRole('button', { name: 'Close settings' })).toHaveProperty(
      'disabled',
      true,
    );
    const created = invitation(9);
    await act(async () =>
      answer({ status: 201, body: { invitation: created, link: `${ORIGIN}/i/new9#pc1-x` } }),
    );
    await settle();
    expect(within(dialog).getByRole('textbox', { name: 'Invitation link' })).toBeDefined();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says when the list could not be loaded, and retries', async () => {
    const failing = (request: Request): Answer | undefined =>
      request.path === '/invitations'
        ? { status: 500, body: { error: 'internal', message: '' } }
        : undefined;
    const { api } = await connectChat({ members: MEMBERS, answer: failing });
    const dialog = openSettings();
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Invitations' }));
    await settle();
    expect(within(dialog).getByRole('alert').textContent).toMatch(/^This could not be loaded\./);
    api.answer(settingsApi({ invitations: [], audit: [] }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    await settle();
    expect(within(dialog).getByText('No invitations are active.')).toBeDefined();
  });
});
