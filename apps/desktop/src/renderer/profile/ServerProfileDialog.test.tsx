import { build } from '@partycast/testing';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { connectChat, ME, settle } from '../test-support/chat';
import { DIGEST, PNG, profileApi, profileChanges, refusing } from '../test-support/profile';
import { ORIGIN } from '../test-support/render';

async function openProfile(fixture: Parameters<typeof connectChat>[0] = {}) {
  const chat = await connectChat({ answer: profileApi(fixture.me), ...fixture });
  await chat.services.settings.load();
  fireEvent.click(screen.getByRole('button', { name: 'Server options' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Your profile here…' }));
  const dialog = screen.getByRole('dialog', { name: 'Your profile on Os Amigos' });
  return { ...chat, dialog };
}

const radio = (dialog: HTMLElement, name: string) =>
  within(dialog).getByRole('radio', { name }) as HTMLInputElement;

describe('one’s profile on a server', () => {
  it('is offered to every member, and is the server’s own until told to follow', async () => {
    const me = build('Member', { id: 3, nickname: 'Caio', role: 'member' });
    const { dialog } = await openProfile({ me });
    expect(radio(dialog, 'A profile only for this server').checked).toBe(true);
    const field = within(dialog).getByRole('textbox', { name: 'Nickname on this server' });
    expect((field as HTMLInputElement).value).toBe('Caio');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Server options' }));
  });

  it('changes the nickname only this server sees', async () => {
    const { dialog, api } = await openProfile();
    const field = within(dialog).getByRole('textbox', { name: 'Nickname on this server' });
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.submit(field);
    expect(within(dialog).getByRole('alert').textContent).toMatch(/nickname/i);
    fireEvent.change(field, { target: { value: '  Bia  ' } });
    fireEvent.submit(field);
    await settle();
    expect(profileChanges(api.requests)).toEqual([['PATCH', '/me', { nickname: 'Bia' }]]);
    expect(within(dialog).getByRole('status').textContent).toBe('Saved.');
  });

  it('uploads its own picture, and removes it', async () => {
    const { dialog, api, services, push } = await openProfile();
    services.bridge.profile.pickPicture.mockResolvedValue({ ok: true, bytes: PNG, type: 'png' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Choose a picture…' }));
    await settle();
    expect(profileChanges(api.requests)).toEqual([
      ['POST', '/avatars', 'png'],
      ['PATCH', '/me', { avatar: DIGEST }],
    ]);
    await push({ type: 'memberUpdated', member: { ...ME, avatar: DIGEST } });
    await settle();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove picture' }));
    await settle();
    expect(profileChanges(api.requests).at(-1)).toEqual(['DELETE', '/me/avatar', undefined]);
  });

  it('says why a picture was not changed', async () => {
    const answer = refusing((request) => request.path === '/avatars', 415, 'invalid_image');
    const { dialog, services, connection } = await openProfile({ answer });
    const choose = () =>
      fireEvent.click(within(dialog).getByRole('button', { name: 'Choose a picture…' }));
    services.bridge.profile.pickPicture.mockResolvedValue({ ok: false, problem: 'tooLarge' });
    choose();
    await settle();
    expect(within(dialog).getByRole('alert').textContent).toMatch(/too large/);
    services.bridge.profile.pickPicture.mockResolvedValue({ ok: true, bytes: PNG, type: 'png' });
    choose();
    await settle();
    expect(within(dialog).getByRole('alert').textContent).toMatch(/could not use that picture/);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(connection.rest, 'upload').mockRejectedValue(new Error('gone'));
    choose();
    await settle();
    expect(within(dialog).getByRole('alert').textContent).toBe(
      'Your profile here was not changed. Try again.',
    );
  });

  it('follows the default when told to, and says when the server refused it', async () => {
    const answer = refusing((request) => request.method === 'PATCH', 500, 'internal');
    const { dialog, services } = await openProfile({ answer });
    services.profileSync.start();
    await services.settings.changeFrom(({ profile }) => ({
      profile: { ...profile, nickname: 'Bia' },
    }));
    fireEvent.click(radio(dialog, 'My default profile'));
    await settle();
    expect(services.settings.get().profile.servers).toEqual({
      [ORIGIN]: { follows: true, sent: null },
    });
    expect(radio(dialog, 'My default profile').checked).toBe(true);
    expect(within(dialog).getByRole('alert').textContent).toMatch(
      /^Your default profile could not be sent to this server\. The server hit an unexpected error/,
    );
    fireEvent.click(radio(dialog, 'A profile only for this server'));
    await settle();
    expect(services.settings.get().profile.servers).toEqual({ [ORIGIN]: { follows: false } });
  });
});

describe('members’ pictures', () => {
  it('show in place of initials once loaded, and initials while they cannot be', async () => {
    const bruno = build('Member', { id: 2, nickname: 'Bruno', role: 'member', avatar: DIGEST });
    const caio = build('Member', {
      id: 3,
      nickname: 'Caio',
      role: 'member',
      avatar: 'b'.repeat(64),
    });
    const { container } = await connectChat({ answer: profileApi(), members: [ME, bruno, caio] });
    await act(settle);
    const pictures = container.querySelectorAll('img.chip--picture');
    expect([...pictures].map((img) => img.getAttribute('src'))).toEqual(['blob:picture']);
    expect(screen.getAllByText('C').length).toBeGreaterThan(0);
  });
});
