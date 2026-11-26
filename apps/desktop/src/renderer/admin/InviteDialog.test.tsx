import { build } from '@partycast/testing';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { type Answer, connectChat, ME, type Request, settle } from '../test-support/chat';
import { ORIGIN } from '../test-support/render';
import { COPIED_MS } from './InviteDialog';

// connectChat pins this fingerprint for the server.
const LINK = `${ORIGIN}/i/AbC123#pc1-x`;
const INVITATION = build('Invitation', {
  id: 5,
  role: 'member',
  uses: 0,
  createdAt: 1_768_478_400,
  createdBy: 1,
  expiresAt: undefined,
});

const created =
  (link = LINK) =>
  (request: Request): Answer | undefined =>
    request.method === 'POST' && request.path === '/invitations'
      ? { status: 201, body: { invitation: INVITATION, link } }
      : undefined;

/** A server answering invitations, whose app copies through the bridge as main would. */
async function connect(fixture: Parameters<typeof connectChat>[0] = {}) {
  const chat = await connectChat({ answer: created(), ...fixture });
  const copy = chat.services.bridge.servers.copyInvitationLink;
  copy.mockResolvedValue({ ok: true, value: null });
  return { ...chat, copy };
}

function openInvite(name = 'Invite people') {
  fireEvent.click(screen.getByRole('button', { name: /^(Server options|Opções do servidor)$/ }));
  fireEvent.click(screen.getByRole('menuitem', { name }));
  return screen.getByRole('dialog');
}

const posted = (requests: readonly Request[]) =>
  requests.filter((r) => r.method === 'POST').map((r) => r.body);

describe('inviting people', () => {
  it('creates a member link for 7 days by default, then copies it', async () => {
    const { api, services, copy: copied } = await connect();
    const dialog = openInvite();
    expect(dialog.getAttribute('aria-label')).toBe('Invite people to Os Amigos');
    const role = within(dialog).getByRole('combobox', { name: 'Join as' }) as HTMLSelectElement;
    expect(role.value).toBe('member');
    expect([...role.options].map((o) => o.text)).toEqual(['Admin', 'Moderator', 'Member']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create link' }));
    await settle();
    expect(posted(api.requests)).toEqual([{ role: 'member', expiresIn: 604_800 }]);
    const link = within(dialog).getByRole('textbox', { name: 'Invitation link' });
    expect((link as HTMLInputElement).value).toBe(LINK);
    const copy = within(dialog).getByRole('button', { name: 'Copy' });
    expect(document.activeElement).toBe(copy);
    await act(async () => fireEvent.click(copy));
    expect(copied).toHaveBeenCalledWith(ORIGIN, LINK);
    expect(copy.textContent).toBe('Copied');
    act(() => services.clock.advance(COPIED_MS));
    expect(copy.textContent).toBe('Copy');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('sends the role, uses and expiry the member picks', async () => {
    const { api } = await connect();
    const dialog = openInvite();
    const pick = (name: string, option: string) => {
      const select = within(dialog).getByRole('combobox', { name }) as HTMLSelectElement;
      const value = [...select.options].find((o) => o.text === option)?.value;
      fireEvent.change(select, { target: { value } });
    };
    pick('Join as', 'Moderator');
    pick('Number of uses', '5 uses');
    pick('Expires after', 'Never');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create link' }));
    await settle();
    expect(posted(api.requests)).toEqual([{ role: 'moderator', maxUses: 5 }]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create another link' }));
    expect(within(dialog).getByRole('button', { name: 'Create link' })).toBeDefined();
    expect(document.activeElement).toBe(within(dialog).getByRole('combobox', { name: 'Join as' }));
  });

  it('lets a member invite only as member, in Brazilian Portuguese', async () => {
    const me = build('Member', { id: 1, nickname: 'Ana', role: 'member' });
    await connect({ me, locale: 'pt-BR' });
    fireEvent.click(screen.getByRole('button', { name: 'Opções do servidor' }));
    expect(screen.queryByRole('menuitem', { name: 'Configurações do servidor' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Convidar pessoas' }));
    const role = screen.getByRole('combobox', { name: 'Entra como' }) as HTMLSelectElement;
    expect([...role.options].map((o) => o.text)).toEqual(['Membro']);
  });

  it('shows no link that does not lead to this server, but says one was created', async () => {
    await connect({ answer: created('https://elsewhere.example/i/AbC123#pc1-x') });
    const dialog = openInvite();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create link' }));
    await settle();
    expect(within(dialog).getByRole('alert').textContent).toMatch(
      /^An invitation was created, but the link the server gave for it could not be verified/,
    );
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Done' }));
  });

  it('cannot be closed while an invitation is being created', async () => {
    let answer: (value: Answer) => void = () => undefined;
    const held = (request: Request) =>
      request.method === 'POST' ? new Promise<Answer>((resolve) => (answer = resolve)) : undefined;
    await connect({ answer: held });
    const dialog = openInvite();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create link' }));
    await settle();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBe(dialog);
    await act(async () => answer({ status: 201, body: { invitation: INVITATION, link: LINK } }));
    await settle();
    expect(within(dialog).getByRole('textbox', { name: 'Invitation link' })).toBeDefined();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('invites as member after a demotion takes the chosen role away', async () => {
    const { api, push } = await connect();
    const dialog = openInvite();
    const role = within(dialog).getByRole('combobox', { name: 'Join as' }) as HTMLSelectElement;
    fireEvent.change(role, { target: { value: 'moderator' } });
    await push({ type: 'memberUpdated', member: { ...ME, role: 'moderator' } });
    expect([role.value, [...role.options].map((o) => o.text)]).toEqual(['member', ['Member']]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create link' }));
    await settle();
    expect(posted(api.requests)).toEqual([{ role: 'member', expiresIn: 604_800 }]);
  });

  it('says when the link could not be copied', async () => {
    const { copy } = await connect();
    copy.mockResolvedValue({ ok: false, reason: 'invalid_request' });
    const dialog = openInvite();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create link' }));
    await settle();
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Copy' })));
    expect(dialog.textContent).toContain('The link could not be copied.');
  });

  it('closes on Cancel without creating anything', async () => {
    const { api } = await connect();
    fireEvent.click(within(openInvite()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(posted(api.requests)).toEqual([]);
  });
});
