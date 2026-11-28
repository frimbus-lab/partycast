import { build } from '@partycast/testing';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ServerProfile } from '../../shared/settings';
import { connectChat, ME, settle } from '../test-support/chat';
import {
  DIGEST,
  PNG,
  profileApi,
  profileChanges,
  refusing,
  withLost,
} from '../test-support/profile';
import { ORIGIN } from '../test-support/render';
import { holding } from '../test-support/sync';

type Fixture = Parameters<typeof connectChat>[0] & {
  readonly nickname?: string;
  /** The server's record; by default, joined with the default in every field. */
  readonly record?: ServerProfile;
};

/** The dialog for Os Amigos, with `nickname` as the default nickname. */
async function openProfile(fixture: Fixture = {}) {
  const chat = await connectChat({ answer: profileApi(fixture.me), ...fixture });
  const { settings } = chat.services;
  await settings.load();
  const nickname = fixture.nickname ?? '';
  const record = fixture.record ?? { custom: [], sent: { nickname } };
  await chat.services.bridge.profile.setNickname(nickname);
  await settings.changeFrom(({ profile }) => ({
    profile: { ...profile, servers: { [ORIGIN]: record } },
  }));
  fireEvent.click(screen.getByRole('button', { name: 'Server options' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Your profile here…' }));
  const dialog = screen.getByRole('dialog', { name: 'Your profile on Os Amigos' });
  const field = (name: string) => within(within(dialog).getByRole('region', { name }));
  const custom = () => settings.get().profile.servers[ORIGIN]?.custom ?? [];
  return { ...chat, dialog, field, custom };
}

describe('one’s profile on a server', () => {
  it('shows each field following the default, with the default', async () => {
    const { dialog, field, services } = await openProfile({ nickname: 'Bia' });
    expect(field('Nickname').getByText('Your default nickname, Bia.')).toBeDefined();
    expect(
      field('Picture').getByText(/You have none, so this server shows your initials/),
    ).toBeDefined();
    await services.bridge.profile.setPicture(PNG);
    await settle();
    expect(field('Picture').getByText('Your default picture.')).toBeDefined();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Server options' }));
  });

  it('says what the server shows when there is no default nickname', async () => {
    const me = build('Member', { id: 3, nickname: 'Caio', role: 'member' });
    const { field } = await openProfile({ me });
    expect(field('Nickname').getByText(/^Caio\. You have no default nickname/)).toBeDefined();
  });

  it('sets a nickname for this server alone once it is saved, and resets it', async () => {
    const { field, api, custom } = await openProfile({ nickname: 'Bia' });
    const nickname = () => field('Nickname');
    fireEvent.click(nickname().getByRole('button', { name: 'Set a nickname for this server' }));
    expect(custom()).toEqual([]);
    const input = nickname().getByRole('textbox', { name: 'Nickname on this server' });
    expect((input as HTMLInputElement).value).toBe('Ana');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.submit(input);
    expect(nickname().getByRole('alert').textContent).toMatch(/nickname/i);
    expect(custom()).toEqual([]);
    fireEvent.change(input, { target: { value: '  Cy  ' } });
    fireEvent.submit(input);
    await settle();
    expect(custom()).toEqual(['nickname']);
    expect(profileChanges(api.requests)).toEqual([['PATCH', '/me', { nickname: 'Cy' }]]);
    expect(nickname().getByRole('status').textContent).toBe('Saved.');
    fireEvent.click(nickname().getByRole('button', { name: 'Use my default' }));
    await settle();
    expect(custom()).toEqual([]);
    expect(nickname().getByText('Your default nickname, Bia.')).toBeDefined();
  });

  it('keeps following the default when setting a nickname is cancelled or refused', async () => {
    const answer = refusing((request) => request.method === 'PATCH', 400, 'invalid_nickname');
    const { field, custom, services } = await openProfile({ nickname: 'Bia', answer });
    fireEvent.click(
      field('Nickname').getByRole('button', { name: 'Set a nickname for this server' }),
    );
    fireEvent.click(field('Nickname').getByRole('button', { name: 'Cancel' }));
    expect(field('Nickname').getByText('Your default nickname, Bia.')).toBeDefined();
    fireEvent.click(
      field('Nickname').getByRole('button', { name: 'Set a nickname for this server' }),
    );
    fireEvent.submit(field('Nickname').getByRole('textbox'));
    await settle();
    expect(field('Nickname').getByRole('alert').textContent).toMatch(
      /did not accept that nickname/,
    );
    expect(custom()).toEqual([]);
    // What the server was last sent of the default still stands.
    expect(services.settings.get().profile.servers[ORIGIN]?.sent).toEqual({ nickname: 'Bia' });
  });

  it('offers no default nickname to go back to when there is none', async () => {
    const { field, custom } = await openProfile();
    fireEvent.click(
      field('Nickname').getByRole('button', { name: 'Set a nickname for this server' }),
    );
    fireEvent.submit(field('Nickname').getByRole('textbox'));
    await settle();
    expect(custom()).toEqual(['nickname']);
    expect(field('Nickname').queryByRole('button', { name: 'Use my default' })).toBeNull();
  });

  it('chooses a picture for this server alone, removes it, and resets it', async () => {
    const { field, api, services, push, custom } = await openProfile({ nickname: 'Ana' });
    const picture = () => field('Picture');
    services.bridge.profile.pickPicture.mockResolvedValue({ ok: true, bytes: PNG, type: 'png' });
    fireEvent.click(picture().getByRole('button', { name: 'Choose a picture for this server…' }));
    await settle();
    expect(custom()).toEqual(['picture']);
    expect(profileChanges(api.requests)).toEqual([
      ['POST', '/avatars', 'png'],
      ['PATCH', '/me', { avatar: DIGEST }],
    ]);
    await push({ type: 'memberUpdated', member: { ...ME, avatar: DIGEST } });
    fireEvent.click(picture().getByRole('button', { name: 'Remove picture' }));
    await settle();
    expect(profileChanges(api.requests).at(-1)).toEqual(['DELETE', '/me/avatar', undefined]);
    expect(custom()).toEqual(['picture']);
    // Without a default picture, following the default means having none.
    fireEvent.click(picture().getByRole('button', { name: 'Use my default (no picture)' }));
    await settle();
    expect(custom()).toEqual([]);
  });

  it('says why a picture was not changed', async () => {
    const answer = refusing((request) => request.path === '/avatars', 415, 'invalid_image');
    const { field, services, connection, custom } = await openProfile({ answer });
    const choose = () =>
      fireEvent.click(field('Picture').getByRole('button', { name: /^Choose a picture/ }));
    services.bridge.profile.pickPicture.mockResolvedValue({ ok: false, problem: 'tooLarge' });
    choose();
    await settle();
    expect(field('Picture').getByRole('alert').textContent).toMatch(/too large/);
    services.bridge.profile.pickPicture.mockResolvedValue({ ok: true, bytes: PNG, type: 'png' });
    choose();
    await settle();
    expect(field('Picture').getByRole('alert').textContent).toMatch(/could not use that picture/);
    // The server did not take it, so the picture follows the default again.
    expect(custom()).toEqual([]);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(connection.rest, 'upload').mockRejectedValue(new Error('gone'));
    choose();
    await settle();
    expect(field('Picture').getByRole('alert').textContent).toBe(
      'Your profile here was not changed. Try again.',
    );
  });

  it('sends a nickname saved here after the default in flight, so it is the one kept', async () => {
    const gate = holding((request) => (request.body as { nickname?: string })?.nickname === 'Bia');
    const { field, api, services, custom } = await openProfile({
      answer: gate.answer,
      nickname: 'Ana',
    });
    services.profileSync.start();
    await services.bridge.profile.setNickname('Bia');
    await settle();
    fireEvent.click(
      field('Nickname').getByRole('button', { name: 'Set a nickname for this server' }),
    );
    const input = field('Nickname').getByRole('textbox', { name: 'Nickname on this server' });
    fireEvent.change(input, { target: { value: 'Cy' } });
    fireEvent.submit(input);
    await settle();
    expect(profileChanges(api.requests)).toEqual([['PATCH', '/me', { nickname: 'Bia' }]]);
    gate.release();
    await settle();
    expect(profileChanges(api.requests)).toEqual([
      ['PATCH', '/me', { nickname: 'Bia' }],
      ['PATCH', '/me', { nickname: 'Cy' }],
    ]);
    expect(custom()).toEqual(['nickname']);
  });

  it('follows the default when the nickname saved here is the default', async () => {
    const { field, api, custom } = await openProfile({
      nickname: 'Bia',
      record: { custom: ['nickname'], sent: {} },
    });
    const input = field('Nickname').getByRole('textbox', { name: 'Nickname on this server' });
    fireEvent.change(input, { target: { value: ' Bia ' } });
    fireEvent.submit(input);
    await settle();
    expect(custom()).toEqual([]);
    expect(profileChanges(api.requests)).toEqual([]);
  });

  it('drops a picture chosen when joining once the dialog chooses, removes or resets', async () => {
    // The join picture never gets through: it waits, holding a restart to update.
    const gate = holding((request) => request.path === '/avatars');
    const me = { ...ME, avatar: DIGEST };
    const record = { custom: ['picture'], sent: {} } as const;
    const { field, services } = await openProfile({ me, record, answer: gate.answer });
    const { profileSync, pendingWork } = services;
    const picture = () => field('Picture');
    const waiting = () => {
      void profileSync.sendJoinPicture(ORIGIN, PNG);
      expect(pendingWork.held()).toBe(true);
    };
    services.bridge.profile.pickPicture.mockResolvedValue({ ok: true, bytes: PNG, type: 'png' });
    waiting();
    fireEvent.click(picture().getByRole('button', { name: 'Choose a picture…' }));
    await settle();
    expect(pendingWork.held()).toBe(false);
    waiting();
    fireEvent.click(picture().getByRole('button', { name: 'Remove picture' }));
    expect(pendingWork.held()).toBe(false);
    waiting();
    fireEvent.click(picture().getByRole('button', { name: 'Use my default (no picture)' }));
    expect(pendingWork.held()).toBe(false);
  });

  it('says the default of a field that was lost is paused, and keeps the server’s', async () => {
    const record = { custom: ['picture'], sent: { nickname: 'Bia' } } as const;
    const { field, custom, services, api } = await openProfile({ nickname: 'Bia', record });
    const lost = withLost(services.settings.get(), ['nickname', 'picture']);
    await act(async () => services.bridge.changeSettings(lost));
    await settle();
    const nickname = () => field('Nickname');
    expect(
      nickname().getByText(/paused until you keep it in My Profile, so this server keeps Ana/),
    ).toBeDefined();
    const reset = field('Picture').getByRole('button', { name: 'Use my default (no picture)' });
    expect((reset as HTMLButtonElement).disabled).toBe(true);
    expect(field('Picture').getByText(/Using your default again is paused/)).toBeDefined();
    // While paused, a nickname typed here is this server's own, and is sent.
    fireEvent.click(nickname().getByRole('button', { name: 'Set a nickname for this server' }));
    const input = nickname().getByRole('textbox', { name: 'Nickname on this server' });
    fireEvent.change(input, { target: { value: 'Bia' } });
    fireEvent.submit(input);
    await settle();
    expect(custom()).toEqual(['picture', 'nickname']);
    expect(profileChanges(api.requests)).toEqual([['PATCH', '/me', { nickname: 'Bia' }]]);
  });

  it('says when the server refused the default', async () => {
    const answer = refusing((request) => request.method === 'PATCH', 500, 'internal');
    const { dialog, services } = await openProfile({ answer, nickname: 'Ana' });
    services.profileSync.start();
    await services.bridge.profile.setNickname('Bia');
    await settle();
    expect(within(dialog).getByRole('alert').textContent).toMatch(
      /^Your default profile could not be sent to this server\. The server hit an unexpected error/,
    );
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
