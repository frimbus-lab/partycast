import type { Device, Member } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { type Answer, connectChat, ME, type Request, settle } from '../test-support/chat';
import { chooseFor, MEMBERS, NOON, openSettings, settingsApi } from '../test-support/settings';
import { DAY } from './recovery-api';

/** The fake clock's day, at 00:00 UTC: the day a device seen today reports. */
const TODAY = Math.floor(1_800_000_000 / DAY) * DAY;
const DORA = build('Member', { id: 4, nickname: 'Dora', role: 'moderator' });

interface MemberServer {
  devices: Device[];
  /** The refusal the next device revoke or phrase removal gets, if any. */
  refuse?: { status: number; error: string } | undefined;
}

/** The refusal set, once; a rate limit keeps refusing, as the client retries it. */
const refusal = (server: MemberServer): Answer | undefined => {
  const { refuse } = server;
  if (refuse?.status !== 429) {
    server.refuse = undefined;
  }
  return refuse && { status: refuse.status, body: { error: refuse.error, message: '' } };
};

/** Carla's devices, which revoking removes, and removing her phrase. */
function memberApi(server: MemberServer) {
  const settings = settingsApi({ invitations: [], audit: [] });
  return (request: Request): Answer | undefined => {
    if (request.path === '/members/3/devices') {
      return { status: 200, body: server.devices };
    }
    const revoked = Number(request.path.match(/^\/members\/3\/devices\/(\d+)$/)?.[1]);
    if (revoked && request.method === 'DELETE') {
      const refused = refusal(server);
      server.devices = refused ? server.devices : server.devices.filter((d) => d.id !== revoked);
      return refused ?? { status: 204 };
    }
    if (request.path === '/members/3/recovery' && request.method === 'DELETE') {
      return refusal(server) ?? { status: 204 };
    }
    return settings(request);
  };
}

const device = (id: number, label: string, fields: Partial<Device> = {}) =>
  build('Device', {
    id,
    label,
    enrolledVia: 'join',
    addedAt: NOON,
    lastSeenAt: TODAY,
    current: false,
    ...fields,
  });

async function connect(options: { me?: Member; devices?: Device[]; recovery?: boolean } = {}) {
  const server: MemberServer = {
    devices: options.devices ?? [
      device(1, 'Laptop', { lastSeenAt: TODAY - 3 * DAY }),
      device(2, 'Phone', { enrolledVia: 'device', addedBy: 1 }),
    ],
  };
  const me = options.me ?? ME;
  const members = [me, ...[...MEMBERS, DORA].filter((m) => m.id !== me.id)];
  const offered = { devices: true, recovery: options.recovery ?? true };
  const connected = await connectChat({ me, members, offered, answer: memberApi(server) });
  return { ...connected, server };
}

const deletes = (requests: readonly Request[]) => requests.filter((r) => r.method === 'DELETE');

async function openDevices(name = 'Carla') {
  const settings = openSettings('Server settings', 'Members');
  chooseFor(settings, name, `Devices of ${name}`);
  const dialog = screen.getByRole('dialog', { name: `${name}’s devices` });
  await settle();
  return dialog;
}

describe('a member’s devices in Server settings → Members', () => {
  it('lists each device: its name, how and when it was added, and the day last active', async () => {
    await connect();
    const dialog = await openDevices();
    const rows = within(dialog).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^LaptopJoined with it · added Jan 15, 2026 · Active 3 days ago/),
      expect.stringMatching(/^PhoneLinked from another device · added .* · Active today/),
    ]);
  });

  it('revokes one after saying the others stay, and loads the list again', async () => {
    const { api } = await connect();
    const dialog = await openDevices();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Revoke Laptop of Carla' }));
    const question = screen.getByRole('alertdialog', { name: 'Revoke Laptop?' });
    expect(question.textContent).toContain(
      'Laptop is signed out of Os Amigos at once and cannot use it again unless Carla links it again. Carla’s other devices stay signed in.',
    );
    expect(document.activeElement).toBe(within(question).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(question).getByRole('button', { name: 'Revoke' }));
    await settle();
    expect(deletes(api.requests)).toMatchObject([{ path: '/members/3/devices/1' }]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(within(dialog).getAllByRole('listitem')).toHaveLength(1));
    expect(within(dialog).getByRole('status').textContent).toBe(
      'Laptop was signed out. The list shows Carla’s devices now.',
    );
  });

  it('says how the member comes back when the last device goes', async () => {
    await connect({ devices: [device(1, 'Laptop')] });
    const dialog = await openDevices();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Revoke Laptop of Carla' }));
    expect(screen.getByRole('alertdialog').textContent).toContain(
      'Laptop is Carla’s last device here. Revoking it signs Carla out of Os Amigos everywhere, without removing them. To come back, they will need their recovery phrase or a recovery link from an admin.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    await settle();
    expect(within(dialog).getByText(/Carla has no devices on this server\./)).toBeDefined();
  });

  it.each([
    [403, 'forbidden', 'Your role on this server does not allow that.'],
    [404, 'not_found', 'The server could not find that. It may have been deleted.'],
    [429, 'rate_limited', 'Too many attempts in a short time. Wait a minute, then try again.'],
  ])('tells a %i %s refusal in plain words, and reloads', async (status, error, words) => {
    const { server, api, services } = await connect();
    const dialog = await openDevices();
    server.refuse = { status, error };
    fireEvent.click(within(dialog).getByRole('button', { name: 'Revoke Phone of Carla' }));
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    await settle();
    // The client waits out a rate limit twice before it reports it.
    for (let wait = 0; wait < 2; wait += 1) {
      act(() => services.clock.advance(1_000));
      await settle();
    }
    expect(screen.getByRole('alertdialog').textContent).toContain(
      `Phone was not revoked. ${words}`,
    );
    const lists = api.requests.filter((r) => r.path === '/members/3/devices');
    expect(lists.length).toBeGreaterThanOrEqual(2);
  });

  it('offers the list to a moderator for members below, never above or themselves', async () => {
    await connect({ me: DORA });
    const settings = openSettings('Server settings', 'Members');
    fireEvent.click(within(settings).getByRole('button', { name: 'Options for Carla' }));
    expect(screen.getByRole('menuitem', { name: 'Devices of Carla' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: /recovery phrase/ })).toBeNull();
    expect(within(settings).queryByRole('button', { name: 'Options for Bruno' })).toBeNull();
    expect(within(settings).queryByRole('button', { name: 'Options for Dora' })).toBeNull();
  });

  it('offers nothing where the server does not list devices or take phrases', async () => {
    await connectChat({ members: MEMBERS, answer: memberApi({ devices: [] }) });
    const settings = openSettings('Server settings', 'Members');
    fireEvent.click(within(settings).getByRole('button', { name: 'Options for Carla' }));
    expect(screen.queryByRole('menuitem', { name: /Devices of|recovery phrase/ })).toBeNull();
  });
});

describe('removing a member’s recovery phrase', () => {
  const ask = () => {
    const settings = openSettings('Server settings', 'Members');
    chooseFor(settings, 'Carla', 'Remove Carla’s recovery phrase');
    return {
      settings,
      question: screen.getByRole('alertdialog', { name: 'Remove Carla’s recovery phrase?' }),
    };
  };

  it('says what it means without claiming there was one, then removes it', async () => {
    const { api } = await connect();
    const { settings, question } = ask();
    expect(question.textContent).toContain(
      'If Carla has a recovery phrase on this server, it stops working here at once',
    );
    expect(question.textContent).toContain(
      'A change to their phrase that is waiting is cancelled too.',
    );
    expect(question.textContent).toContain('Carla can set a new phrase from one of their devices.');
    expect(question.textContent).toContain('the server answers the same either way');
    fireEvent.click(within(question).getByRole('button', { name: 'Remove phrase' }));
    await settle();
    expect(deletes(api.requests)).toMatchObject([{ path: '/members/3/recovery' }]);
    expect(
      within(settings).getByText('Carla has no recovery phrase on this server now.'),
    ).toBeDefined();
  });

  it('keeps the question open with the reason when the server refuses', async () => {
    const { server } = await connect();
    server.refuse = { status: 403, error: 'forbidden' };
    const { question } = ask();
    fireEvent.click(within(question).getByRole('button', { name: 'Remove phrase' }));
    await settle();
    expect(within(question).getByRole('alert').textContent).toBe(
      'Carla’s recovery phrase was not removed. Your role on this server does not allow that.',
    );
  });

  it('is offered to admins for members below them, never where phrases are not taken', async () => {
    await connect({ me: MEMBERS[1] as Member });
    const settings = openSettings('Server settings', 'Members');
    fireEvent.click(within(settings).getByRole('button', { name: 'Options for Carla' }));
    expect(screen.getByRole('menuitem', { name: 'Remove Carla’s recovery phrase' })).toBeDefined();
    expect(within(settings).queryByRole('button', { name: 'Options for Ana' })).toBeNull();
  });

  it('is not offered where the server takes no phrases', async () => {
    await connect({ recovery: false });
    const settings = openSettings('Server settings', 'Members');
    fireEvent.click(within(settings).getByRole('button', { name: 'Options for Carla' }));
    expect(screen.queryByRole('menuitem', { name: /recovery phrase/ })).toBeNull();
  });
});
