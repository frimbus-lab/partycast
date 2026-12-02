import type { Member } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { type Answer, connectChat, ME, type Request, settle } from '../test-support/chat';
import { ORIGIN } from '../test-support/render';
import { MEMBERS, openSettings, settingsApi } from '../test-support/settings';

const NEWCOMER = build('Member', { id: 7, nickname: 'Nina', role: 'newMember' });
const INVITATION = build('Invitation', { id: 5, role: 'newMember', createdAt: 1 });

/** A server with approval (it answers `/server`), invitations and the settings. */
function approvalApi(welcomeChannelId = 1) {
  const settings = settingsApi({ invitations: [], audit: [] });
  return (request: Request): Answer | undefined => {
    if (request.path === '/server') {
      return { status: 200, body: { welcomeChannelId } };
    }
    if (request.method === 'POST' && request.path === '/invitations') {
      return { status: 201, body: { invitation: INVITATION, link: `${ORIGIN}/i/a1#pc1-x` } };
    }
    if (request.method === 'PATCH' && request.path === '/members/7') {
      return { status: 200, body: { ...NEWCOMER, role: 'member' } };
    }
    return settings(request);
  };
}

const posted = (requests: readonly Request[]) =>
  requests.filter((r) => r.method !== 'GET').map((r) => [r.method, r.path, r.body]);

async function as(me: Member, members: Member[] = [me, NEWCOMER]) {
  return connectChat({ me, members, answer: approvalApi() });
}

function openInvite() {
  fireEvent.click(screen.getByRole('button', { name: 'Server options' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Invite people' }));
  return screen.getByRole('dialog');
}

describe('invitations that need approval', () => {
  it('need approval by default, and a moderator may turn it off', async () => {
    const { api } = await as({ ...ME, role: 'moderator' });
    const dialog = openInvite();
    const approval = within(dialog).getByRole('switch', { name: 'Needs approval' });
    expect((approval as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create link' }));
    await settle();
    expect(posted(api.requests).at(-1)).toEqual([
      'POST',
      '/invitations',
      expect.objectContaining({ role: 'newMember' }),
    ]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create another link' }));
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Needs approval' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create link' }));
    await settle();
    expect(posted(api.requests).at(-1)).toEqual([
      'POST',
      '/invitations',
      expect.objectContaining({ role: 'member' }),
    ]);
  });

  it('always need approval when a member invites', async () => {
    await as({ ...ME, role: 'member' });
    const approval = within(openInvite()).getByRole('switch', { name: 'Needs approval' });
    expect([
      (approval as HTMLInputElement).checked,
      (approval as HTMLInputElement).disabled,
    ]).toEqual([true, true]);
  });

  it('are not offered by a server without approval', async () => {
    await connectChat({ answer: settingsApi({ invitations: [], audit: [] }) });
    expect(within(openInvite()).queryByRole('switch', { name: 'Needs approval' })).toBeNull();
  });
});

describe('approving new members', () => {
  it('tells moderators people are waiting, and Review opens the settings', async () => {
    await as({ ...ME, role: 'moderator' });
    expect(screen.getByText(/1 new member is waiting for approval/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    const dialog = screen.getByRole('dialog', { name: 'Server settings' });
    expect(within(dialog).getByRole('tab', { selected: true }).textContent).toBe('Members');
    expect(within(dialog).getByRole('region', { name: 'Waiting for approval' })).toBeDefined();
  });

  it('approves a new member from the top of the members section', async () => {
    const { api, push } = await as({ ...ME, role: 'moderator' });
    const dialog = openSettings('Server settings', 'Members');
    const waiting = within(dialog).getByRole('region', { name: 'Waiting for approval' });
    fireEvent.click(within(waiting).getByRole('button', { name: 'Approve Nina' }));
    await settle();
    expect(posted(api.requests)).toEqual([['PATCH', '/members/7', { role: 'member' }]]);
    await push({ type: 'memberUpdated', member: { ...NEWCOMER, role: 'member' } });
    expect(within(dialog).queryByRole('region', { name: 'Waiting for approval' })).toBeNull();
  });

  it('tells a new member why they see only the welcome channel', async () => {
    await as(NEWCOMER, [NEWCOMER, ...MEMBERS]);
    expect(
      screen.getByText(/you see only this channel until a moderator approves you/),
    ).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Server options' }));
    expect(screen.getByRole('menuitem', { name: 'Leave server' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: 'Invite people' })).toBeNull();
  });
});

describe('when the server’s profile cannot be loaded', () => {
  it('needs approval meanwhile, and tries again until it knows', async () => {
    let failures = 1;
    const approval = approvalApi();
    const answer = (request: Request): Answer | undefined => {
      if (request.path === '/server' && failures > 0) {
        failures -= 1;
        return { status: 503, body: { error: 'busy', message: '' } };
      }
      return approval(request);
    };
    const { api, services, connection } = await connectChat({ me: ME, members: MEMBERS, answer });
    expect(connection.getState().approvals).toBeUndefined();
    const dialog = openInvite();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create link' }));
    await settle();
    expect(posted(api.requests).at(-1)).toEqual([
      'POST',
      '/invitations',
      expect.objectContaining({ role: 'newMember' }),
    ]);
    services.clock.advance(1_000);
    await settle();
    expect(connection.getState().approvals).toBe(true);
  });
});

describe('approving from the member list', () => {
  it('offers Approve on a new member’s row', async () => {
    const { api } = await as({ ...ME, role: 'moderator' });
    const members = screen.getByRole('complementary', { name: /Members/ });
    fireEvent.click(within(members).getByRole('button', { name: 'Options for Nina' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Approve Nina' }));
    await settle();
    expect(posted(api.requests)).toEqual([['PATCH', '/members/7', { role: 'member' }]]);
  });
});

describe('a new member without a welcome channel', () => {
  it('waits for approval on a friendly screen', async () => {
    await connectChat({ me: NEWCOMER, members: [NEWCOMER, ...MEMBERS], channels: [] });
    expect(screen.getByText('Waiting for approval')).toBeDefined();
    expect(screen.getByText(/and then you will see every channel/)).toBeDefined();
  });
});

describe('the welcome channel setting', () => {
  it('sends the chosen channel only on Apply, and keeps the select usable', async () => {
    const { api } = await as(ME, MEMBERS);
    const dialog = openSettings();
    const select = within(dialog).getByRole('combobox', { name: 'Welcome channel' });
    expect(within(dialog).queryByRole('button', { name: 'Have no welcome channel' })).toBeNull();
    fireEvent.change(select, { target: { value: '' } });
    await settle();
    expect(posted(api.requests)).toEqual([]);
    const apply = within(dialog).getByRole('button', { name: 'Have no welcome channel' });
    fireEvent.click(apply);
    expect((select as HTMLSelectElement).disabled).toBe(false);
    await settle();
    expect(posted(api.requests)).toEqual([['PATCH', '/server', { welcomeChannelId: null }]]);
  });

  it('offers text channels only, which the server accepts', async () => {
    const channels = [
      build('Channel', { id: 1, name: 'general', kind: 'text', position: 0 }),
      build('Channel', { id: 2, name: 'lounge', kind: 'voice', position: 1 }),
    ];
    await connectChat({ me: ME, members: MEMBERS, channels, answer: approvalApi() });
    const dialog = openSettings();
    const select = within(dialog).getByRole('combobox', { name: 'Welcome channel' });
    const options = within(select)
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(options).toEqual(['None', '#general']);
  });

  it('keeps a newer choice when an earlier one is applied', async () => {
    const channels = [
      build('Channel', { id: 1, name: 'general', kind: 'text', position: 0 }),
      build('Channel', { id: 2, name: 'random', kind: 'text', position: 1 }),
    ];
    const { api } = await connectChat({
      me: ME,
      members: MEMBERS,
      channels,
      answer: approvalApi(),
    });
    const dialog = openSettings();
    const select = within(dialog).getByRole('combobox', { name: 'Welcome channel' });
    fireEvent.change(select, { target: { value: '' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Have no welcome channel' }));
    fireEvent.change(select, { target: { value: '2' } });
    await settle();
    expect(posted(api.requests)).toHaveLength(1);
    expect((select as HTMLSelectElement).value).toBe('2');
    const apply = 'Make #random the welcome channel';
    expect(within(dialog).getByRole('button', { name: apply })).toBeDefined();
  });

  it('drops the Apply button when the current channel is chosen again', async () => {
    await as(ME, MEMBERS);
    const dialog = openSettings();
    const select = within(dialog).getByRole('combobox', { name: 'Welcome channel' });
    fireEvent.change(select, { target: { value: '' } });
    fireEvent.change(select, { target: { value: '1' } });
    expect(within(dialog).queryByRole('button', { name: /welcome channel$/ })).toBeNull();
  });
});
