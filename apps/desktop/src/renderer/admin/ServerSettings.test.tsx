import { build } from '@partycast/testing';
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { connectChat, ME, type Request, settle } from '../test-support/chat';
import { connectSettings, MEMBERS, openSettings, settingsApi } from '../test-support/settings';
import { SERVER_SECTIONS, serverSections } from './ServerSettings';

describe('server settings', () => {
  it('opens as a page on the overview, the host’s server name read-only', async () => {
    await connectSettings();
    const dialog = openSettings();
    const tab = within(dialog).getByRole('tab', { name: 'Overview' });
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab);
    const panel = within(dialog).getByRole('tabpanel', { name: 'Overview' });
    expect(within(panel).getByRole('heading', { name: 'Overview', level: 1 })).toBeDefined();
    const name = within(panel).getByRole('textbox', { name: 'Server name' }) as HTMLInputElement;
    expect([name.value, name.readOnly]).toEqual(['Os Amigos', true]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close settings' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers moderators the overview, the members and the bans', () => {
    expect(SERVER_SECTIONS).toEqual([
      'overview',
      'members',
      'bans',
      'invitations',
      'access',
      'audit',
    ]);
    expect(serverSections(build('Member', { role: 'admin' }))).toBe(SERVER_SECTIONS);
    const moderator = serverSections(build('Member', { role: 'moderator' }));
    expect(moderator).toEqual(['overview', 'members', 'bans']);
  });

  it('shows and focuses the section an arrow moves to, wrapping at the ends', async () => {
    await connectSettings();
    const tabs = within(openSettings()).getByRole('tablist', { name: 'Server settings' });
    expect(tabs.getAttribute('aria-orientation')).toBe('vertical');
    fireEvent.keyDown(within(tabs).getByRole('tab', { selected: true }), { key: 'ArrowUp' });
    const audit = within(tabs).getByRole('tab', { name: 'Audit log' });
    expect([document.activeElement, audit.getAttribute('aria-selected')]).toEqual([audit, 'true']);
    fireEvent.keyDown(audit, { key: 'a' });
    expect(audit.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(audit, { key: 'ArrowDown' });
    expect(within(tabs).getByRole('tab', { selected: true }).textContent).toBe('Overview');
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'End' });
    expect(document.activeElement).toBe(audit);
    await settle();
  });

  it('closes for good when the member is demoted, focusing the server’s name', async () => {
    const { push } = await connectSettings();
    openSettings();
    await push({ type: 'memberUpdated', member: { ...ME, role: 'member' } });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Os Amigos' }));
    fireEvent.click(screen.getByRole('button', { name: 'Server options' }));
    expect(screen.queryByRole('menuitem', { name: 'Server settings' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Invite people' })).toBeDefined();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await push({ type: 'memberUpdated', member: ME });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the members section', () => {
  const select = (dialog: HTMLElement, name: string) =>
    within(dialog).getByRole('combobox', { name: `Role of ${name}` }) as HTMLSelectElement;
  const patches = (requests: readonly Request[]) => requests.filter((r) => r.method === 'PATCH');

  it('changes a role only on Apply, following realtime updates', async () => {
    const { api, push } = await connectSettings();
    const dialog = openSettings('Server settings', 'Members');
    const bruno = select(dialog, 'Bruno');
    expect(within(dialog).queryByRole('combobox', { name: /Role of Ana/ })).toBeNull();
    expect(within(dialog).getByText('Ana (you)')).toBeDefined();
    for (const role of ['moderator', 'member', 'moderator']) {
      fireEvent.change(bruno, { target: { value: role } });
    }
    await settle();
    expect([bruno.value, patches(api.requests)]).toEqual(['moderator', []]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Make Bruno Moderator' }));
    await settle();
    expect(patches(api.requests)).toEqual([
      expect.objectContaining({ path: '/members/2', body: { role: 'moderator' } }),
    ]);
    await push({ type: 'memberUpdated', member: { ...MEMBERS[1], role: 'member' } });
    expect(bruno.value).toBe('member');
    expect(within(dialog).queryByRole('button', { name: /^Make Bruno/ })).toBeNull();
  });

  it('keeps each row in place when a role changes, so focus stays on it', async () => {
    const { push } = await connectSettings();
    const dialog = openSettings('Server settings', 'Members');
    const names = () =>
      within(dialog)
        .getAllByRole('listitem')
        .map((row) => row.textContent);
    const before = names();
    const bruno = select(dialog, 'Bruno');
    bruno.focus();
    await push({ type: 'memberUpdated', member: { ...MEMBERS[1], role: 'member' } });
    await push({ type: 'memberUpdated', member: { ...MEMBERS[2], role: 'moderator' } });
    expect(names()).toEqual(before);
    expect(document.activeElement).toBe(bruno);
  });

  it('shows the server’s role again, with the reason, when a change is refused', async () => {
    await connectSettings();
    const dialog = openSettings('Server settings', 'Members');
    const carla = select(dialog, 'Carla');
    fireEvent.change(carla, { target: { value: 'admin' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Make Carla Admin' }));
    await settle();
    expect(carla.value).toBe('member');
    expect(within(dialog).getByRole('alert').textContent).toBe(
      'Carla’s role was not changed. Your role on this server does not allow that.',
    );
    fireEvent.change(carla, { target: { value: 'moderator' } });
    expect([carla.value, within(dialog).queryByRole('alert')]).toEqual(['moderator', null]);
  });

  it('shows a role from a newer server as unknown, not as member', async () => {
    const newer = { ...build('Member', { id: 4, nickname: 'Davi' }), role: 'streamer' as never };
    const owner = build('Member', { id: 5, nickname: 'Eva', role: 'owner' });
    await connectChat({
      members: [...MEMBERS, newer, owner],
      answer: settingsApi({ invitations: [], audit: [] }),
    });
    const dialog = openSettings('Server settings', 'Members');
    expect(select(dialog, 'Davi').selectedOptions[0]?.text).toBe('Unknown role');
    expect(within(dialog).getByText('Eva').closest('li')?.textContent).toContain('Owner');
  });
});
