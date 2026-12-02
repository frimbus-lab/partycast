import type { Ban } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { type Answer, connectChat, ME, type Request, settle } from '../test-support/chat';
import { chooseFor, MEMBERS, NOON, openSettings, settingsApi } from '../test-support/settings';

const MODERATOR = { ...ME, role: 'moderator' as const };
const DAVI = build('Member', { id: 4, nickname: 'Davi', role: 'moderator' });

const ban = (id: number, role: Ban['role'] = 'member') =>
  build('Ban', {
    id,
    memberId: 10 + id,
    nickname: `Gone ${id}`,
    role,
    bannedAt: NOON,
    bannedBy: 1,
  });

/** The settings endpoints, plus kicking, banning and the bans in `bans`. */
function moderationApi(bans: Ban[], refuse = false) {
  const settings = settingsApi({ invitations: [], audit: [] });
  return (request: Request): Answer | undefined => {
    if (refuse && request.method !== 'GET') {
      return { status: 403, body: { error: 'forbidden', message: '' } };
    }
    if (request.path === '/bans' && request.method === 'GET') {
      return { status: 200, body: bans };
    }
    if (request.path === '/bans') {
      return { status: 201, body: ban(9) };
    }
    if (request.method === 'DELETE' && /^\/(members|bans)\/\d+$/.test(request.path)) {
      return { status: 204 };
    }
    return settings(request);
  };
}

const changes = (requests: readonly Request[]) => requests.filter((r) => r.method !== 'GET');

async function asModerator(bans: Ban[] = [], refuse = false) {
  const members = [MODERATOR, ...MEMBERS.slice(1), DAVI];
  return connectChat({ me: MODERATOR, members, answer: moderationApi(bans, refuse) });
}

describe('removing members', () => {
  it('lets a moderator open the settings with only the overview, members and bans', async () => {
    await asModerator();
    const dialog = openSettings();
    const tabs = within(dialog)
      .getAllByRole('tab')
      .map((tab) => tab.textContent);
    expect(tabs).toEqual(['Overview', 'Members', 'Bans']);
    expect(within(dialog).queryByRole('button', { name: /icon/ })).toBeNull();
  });

  it('offers Kick and Ban, in a row’s menu, only on members ranked below the moderator', async () => {
    await asModerator();
    const dialog = openSettings('Server settings', 'Members');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Options for Carla' }));
    expect(screen.getByRole('menuitem', { name: 'Kick Carla' })).toBeDefined();
    expect(screen.getByRole('menuitem', { name: 'Ban Carla' })).toBeDefined();
    for (const name of ['Ana', 'Bruno', 'Davi']) {
      expect(within(dialog).queryByRole('button', { name: `Options for ${name}` })).toBeNull();
    }
  });

  it('asks before kicking, with Cancel focused, and sends nothing on Cancel', async () => {
    const { api } = await asModerator();
    const dialog = openSettings('Server settings', 'Members');
    chooseFor(dialog, 'Carla', 'Kick Carla');
    const question = screen.getByRole('alertdialog', { name: 'Kick Carla?' });
    const cancel = within(question).getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel);
    expect(changes(api.requests)).toEqual([]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Server settings' })).toBe(dialog);
  });

  it('kicks and bans once confirmed, and the row goes with the server’s event', async () => {
    const { api, push } = await asModerator();
    const dialog = openSettings('Server settings', 'Members');
    chooseFor(dialog, 'Carla', 'Ban Carla');
    const question = screen.getByRole('alertdialog', { name: 'Ban Carla?' });
    fireEvent.click(within(question).getByRole('button', { name: 'Ban' }));
    await settle();
    expect(changes(api.requests)).toEqual([
      expect.objectContaining({ method: 'POST', path: '/bans', body: { memberId: 3 } }),
    ]);
    await push({ type: 'memberRemoved', memberId: 3 });
    expect(within(dialog).queryByText('Carla')).toBeNull();
    expect(document.activeElement).toBe(within(dialog).getByRole('tab', { name: 'Members' }));
  });

  it('says why the server refused a removal', async () => {
    await asModerator([], true);
    const dialog = openSettings('Server settings', 'Members');
    chooseFor(dialog, 'Carla', 'Kick Carla');
    const question = screen.getByRole('alertdialog', { name: 'Kick Carla?' });
    fireEvent.click(within(question).getByRole('button', { name: 'Kick' }));
    await settle();
    expect(within(question).getByRole('alert').textContent).toBe(
      'Carla was not removed. Your role on this server does not allow that.',
    );
  });
});

describe('the bans tab', () => {
  const openBans = () => {
    const dialog = openSettings();
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Bans' }));
    return dialog;
  };

  it('lists bans and lifts the ones the moderator ranks above', async () => {
    const { api } = await asModerator([ban(1), ban(2, 'admin')]);
    const dialog = openBans();
    await settle();
    expect(within(dialog).getByText('Gone 1')).toBeDefined();
    expect(within(dialog).queryByRole('button', { name: 'Lift the ban on Gone 2' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lift the ban on Gone 1' }));
    await settle();
    expect(changes(api.requests)).toEqual([
      expect.objectContaining({ method: 'DELETE', path: '/bans/1' }),
    ]);
    expect(api.requests.filter((r) => r.path === '/bans' && r.method === 'GET')).toHaveLength(2);
  });

  it('names who banned, by the nickname kept once they are gone', async () => {
    const byFormer = { ...ban(3), bannedBy: 30, bannedByNickname: 'Old Mod' };
    await asModerator([byFormer]);
    const dialog = openBans();
    await settle();
    expect(within(dialog).getByText(/^Banned by Old Mod/)).toBeDefined();
  });

  it('says when nobody is banned', async () => {
    await asModerator();
    const dialog = openBans();
    await settle();
    expect(within(dialog).getByText('Nobody is banned.')).toBeDefined();
  });
});

describe('the server icon', () => {
  it('lets admins remove the icon, which every client then hears', async () => {
    const icon = 'a'.repeat(64);
    const answer = (request: Request): Answer | undefined =>
      request.path === '/server'
        ? { status: 200, body: { icon } }
        : request.path === '/server/icon'
          ? { status: 200, body: {} }
          : settingsApi({ invitations: [], audit: [] })(request);
    const { api, push } = await connectChat({ members: MEMBERS, answer });
    const dialog = openSettings();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove icon' }));
    await settle();
    expect(changes(api.requests)).toEqual([
      expect.objectContaining({ method: 'DELETE', path: '/server/icon' }),
    ]);
    await push({ type: 'serverUpdated', server: {} });
    expect(within(dialog).getByRole('button', { name: 'Add an icon' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Remove icon' })).toBeNull();
  });
});

describe('leaving the server', () => {
  it('is in the server menu for every member, and the main process asks and leaves', async () => {
    const { services } = await connectChat({ me: { ...ME, role: 'member' } });
    services.bridge.servers.leave.mockResolvedValue({ ok: false, reason: 'forbidden' });
    fireEvent.click(screen.getByRole('button', { name: 'Server options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Leave server' }));
    await settle();
    expect(services.bridge.servers.leave).toHaveBeenCalledWith('https://amigos.example.com');
    expect(screen.getByRole('alert').textContent).toMatch(/^You did not leave the server\./);
  });
});

describe('the member list', () => {
  it('lets a moderator kick from a member’s row, after a question', async () => {
    const { api, push } = await asModerator();
    const members = screen.getByRole('complementary', { name: /Members/ });
    expect(within(members).queryByRole('button', { name: 'Options for Bruno' })).toBeNull();
    fireEvent.click(within(members).getByRole('button', { name: 'Options for Carla' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Kick Carla' }));
    const question = screen.getByRole('alertdialog', { name: 'Kick Carla?' });
    expect(document.activeElement).toBe(within(question).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(question).getByRole('button', { name: 'Kick' }));
    await settle();
    expect(changes(api.requests)).toEqual([
      expect.objectContaining({ method: 'DELETE', path: '/members/3' }),
    ]);
    await push({ type: 'memberRemoved', memberId: 3 });
    expect(within(members).queryByText('Carla')).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement?.id).toBe('members-title');
  });
});
