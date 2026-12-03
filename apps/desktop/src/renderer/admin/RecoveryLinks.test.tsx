import type { Device, Member, RecoveryLinkInfo } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { type Answer, connectChat, ME, type Request, settle } from '../test-support/chat';
import { ORIGIN } from '../test-support/render';
import { chooseFor, MEMBERS, NOON, openSettings, settingsApi } from '../test-support/settings';
import { DAY } from './recovery-api';

/** The fake clock's day, at 00:00 UTC: the day a device seen today reports. */
const TODAY = Math.floor(1_800_000_000 / DAY) * DAY;
const CODE = 'ucq2fi5euwtkpkfjvkv2zlnov4';
const LINK = `${ORIGIN}/r/${CODE}#pc1-x`;

const link = (id: number, fields: Partial<RecoveryLinkInfo> = {}) =>
  build('RecoveryLinkInfo', {
    id,
    memberId: 3,
    createdBy: 1,
    createdAt: NOON,
    expiresAt: NOON + DAY,
    signOutDevices: true,
    ...fields,
  });

/** The link as the host's command line made it: nobody is its maker. */
const hostMade = ({ createdBy: _maker, ...made }: RecoveryLinkInfo): RecoveryLinkInfo => made;

interface RecoveryServer {
  links: RecoveryLinkInfo[];
  devices: Device[];
  /** The link the server answers on creation. */
  created?: string;
}

/** The settings endpoints with recovery links, answering from `server`. */
function recoveryApi(server: RecoveryServer) {
  const settings = settingsApi({ invitations: [], audit: [] });
  return (request: Request): Answer | undefined => {
    if (request.path === '/recovery-links') {
      return { status: 200, body: server.links };
    }
    if (/^\/members\/\d+\/devices$/.test(request.path)) {
      return { status: 200, body: server.devices };
    }
    if (/^\/members\/\d+\/recovery-links$/.test(request.path)) {
      server.links = [link(9), ...server.links.filter((l) => l.memberId !== 3)];
      const body = { id: 9, link: server.created ?? LINK, expiresAt: NOON + DAY };
      return { status: 201, body };
    }
    if (request.method === 'DELETE' && /^\/recovery-links\/\d+$/.test(request.path)) {
      server.links = server.links.filter((l) => `/recovery-links/${l.id}` !== request.path);
      return { status: 204 };
    }
    return settings(request);
  };
}

const seen = (label: string, days: number) =>
  build('Device', { label, lastSeenAt: TODAY - days * DAY, current: false });

async function connect(
  options: { me?: Member; recoveryLinks?: boolean; server?: Partial<RecoveryServer> } = {},
) {
  const server: RecoveryServer = { links: [], devices: [seen('Laptop', 40)], ...options.server };
  const me = options.me ?? ME;
  const members = [me, ...MEMBERS.filter((m) => m.id !== me.id)];
  const connected = await connectChat({
    me,
    members,
    recoveryLinks: options.recoveryLinks ?? true,
    answer: recoveryApi(server),
  });
  return { ...connected, server };
}

const posts = (requests: readonly Request[]) => requests.filter((r) => r.method === 'POST');

async function openDialog(name = 'Carla') {
  const settings = openSettings('Server settings', 'Members');
  chooseFor(settings, name, `Create a recovery link for ${name}`);
  const dialog = screen.getByRole('dialog', { name: `Recovery link for ${name}` });
  await settle();
  return dialog;
}

describe('recovery links in Server settings → Members', () => {
  it('offers the owner a link for an admin too, never for oneself', async () => {
    await connect();
    const settings = openSettings('Server settings', 'Members');
    fireEvent.click(within(settings).getByRole('button', { name: 'Options for Bruno' }));
    expect(
      screen.getByRole('menuitem', { name: 'Create a recovery link for Bruno' }),
    ).toBeDefined();
    expect(within(settings).queryByRole('button', { name: 'Options for Ana' })).toBeNull();
  });

  it('offers an admin a link only for members ranked below them', async () => {
    const bruno = MEMBERS[1] as Member;
    await connect({ me: bruno });
    const settings = openSettings('Server settings', 'Members');
    fireEvent.click(within(settings).getByRole('button', { name: 'Options for Carla' }));
    expect(
      screen.getByRole('menuitem', { name: 'Create a recovery link for Carla' }),
    ).toBeDefined();
    expect(within(settings).queryByRole('button', { name: 'Options for Ana' })).toBeNull();
  });

  it('offers nothing where the server does not take recovery links', async () => {
    const { api } = await connect({ recoveryLinks: false });
    const settings = openSettings('Server settings', 'Members');
    fireEvent.click(within(settings).getByRole('button', { name: 'Options for Carla' }));
    expect(screen.queryByRole('menuitem', { name: /recovery link/ })).toBeNull();
    expect(within(settings).queryByRole('heading', { name: 'Recovery links' })).toBeNull();
    expect(api.requests.some((r) => r.path === '/recovery-links')).toBe(false);
  });

  it('shows when the member’s devices were last active, warning about a recent one', async () => {
    await connect({ server: { devices: [seen('Laptop', 40), seen('Phone', 0)] } });
    const dialog = await openDialog();
    expect(within(dialog).getByText('Laptop')).toBeDefined();
    expect(within(dialog).getByText('Active today')).toBeDefined();
    expect(within(dialog).getByRole('alert').textContent).toBe(
      'One of Carla’s devices was active today. Someone who lost every device would not have been online today. Talk to Carla before you go on.',
    );
  });

  it('does not warn when every device was last seen long ago', async () => {
    await connect();
    const dialog = await openDialog();
    expect(within(dialog).getByText(/^Last active on/)).toBeDefined();
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('makes nothing until the admin confirms the person, then sends the choices', async () => {
    const { api } = await connect();
    const dialog = await openDialog();
    const signOut = within(dialog).getByRole('checkbox', {
      name: 'Sign out Carla’s other devices',
    });
    expect((signOut as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create recovery link' }));
    expect(within(dialog).getByText('Confirm first that you are talking to Carla.')).toBeDefined();
    expect(posts(api.requests)).toEqual([]);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /that I am talking to Carla/ }));
    fireEvent.click(signOut);
    fireEvent.change(within(dialog).getByLabelText('The link works for'), {
      target: { value: String(7 * DAY) },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create recovery link' }));
    await settle();
    expect(posts(api.requests)).toMatchObject([
      { path: '/members/3/recovery-links', body: { expiresIn: 7 * DAY, signOutDevices: false } },
    ]);
  });

  it('names what is at stake in the confirmation', async () => {
    await connect();
    const dialog = await openDialog();
    expect(
      within(dialog).getByRole('checkbox', {
        name: /Whoever opens this link will read and write as Carla in Os Amigos\./,
      }),
    ).toBeDefined();
  });

  it('shows the link once, copies it through the main process, and forgets it on Done', async () => {
    const { services, server } = await connect({ server: { links: [link(4, { memberId: 2 })] } });
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /that I am talking to Carla/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create recovery link' }));
    const field = await within(dialog).findByLabelText('Recovery link');
    expect((field as HTMLInputElement).value).toBe(LINK);
    expect(within(dialog).getByText(/It is shown only now/)).toBeDefined();
    const copy = within(dialog).getByRole('button', { name: 'Copy' });
    await waitFor(() => expect(document.activeElement).toBe(copy));
    fireEvent.click(copy);
    await settle();
    expect(services.bridge.recovery.copyLink).toHaveBeenCalledWith(ORIGIN, LINK);
    expect(within(dialog).getByText(/clears it from the clipboard/)).toBeDefined();
    expect(server.links.map((l) => l.id)).toEqual([9, 4]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByDisplayValue(LINK)).toBeNull();
    const settings = screen.getByRole('dialog', { name: 'Server settings' });
    await waitFor(() =>
      expect(
        within(settings).getAllByRole('button', { name: /^Revoke the recovery link/ }),
      ).toHaveLength(2),
    );
  });

  it('shows no link whose answer names another server', async () => {
    await connect({ server: { created: `https://elsewhere.example.com/r/${CODE}#pc1-x` } });
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /that I am talking to Carla/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create recovery link' }));
    expect(await within(dialog).findByText(/did not name this server/)).toBeDefined();
    expect(within(dialog).queryByLabelText('Recovery link')).toBeNull();
  });

  it('lists the usable links with who made them, and revokes one after asking', async () => {
    const links = [link(5), hostMade(link(4, { memberId: 2, signOutDevices: false }))];
    const { api } = await connect({ server: { links } });
    const settings = openSettings('Server settings', 'Members');
    await settle();
    expect(within(settings).getByText(/Creating a new link for a member revokes/)).toBeDefined();
    expect(
      within(settings).getByText(/Made by Ana · Expires .* · Signs out other devices/),
    ).toBeDefined();
    expect(
      within(settings).getByText(/Made by the host · Expires .* · Keeps other devices/),
    ).toBeDefined();
    fireEvent.click(
      within(settings).getByRole('button', { name: 'Revoke the recovery link for Carla' }),
    );
    const question = screen.getByRole('alertdialog', {
      name: 'Revoke the recovery link for Carla?',
    });
    expect(document.activeElement).toBe(within(question).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(question).getByRole('button', { name: 'Revoke' }));
    await settle();
    expect(api.requests.filter((r) => r.method === 'DELETE')).toMatchObject([
      { path: '/recovery-links/5' },
    ]);
    expect(
      within(settings).queryByRole('button', { name: 'Revoke the recovery link for Carla' }),
    ).toBeNull();
  });

  it('says when no link can be used', async () => {
    await connect();
    const settings = openSettings('Server settings', 'Members');
    expect(await within(settings).findByText('No recovery link can be used now.')).toBeDefined();
  });
});
