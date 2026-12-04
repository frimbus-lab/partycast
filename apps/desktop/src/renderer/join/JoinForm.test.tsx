import { build } from '@partycast/testing';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ServerSession } from '../../shared/servers';
import { DEFAULT_SETTINGS, type ProfileField } from '../../shared/settings';
import { PNG, withLost } from '../test-support/profile';
import { LINK, ORIGIN, preview, renderWith, testServices } from '../test-support/render';
import { JoinForm } from './JoinForm';

const session: ServerSession = {
  server: { origin: ORIGIN, fingerprint: 'pc1-x', name: 'Os Amigos', addedAt: 0 },
  token: 't',
  expiresAt: 1,
  member: build('Member'),
  media: [],
};

interface Defaults {
  readonly nickname?: string;
  readonly picture?: boolean;
  /** The default fields lost, waiting to be confirmed. */
  readonly unconfirmed?: readonly ProfileField[];
}

/** The join form, with a default nickname and picture if given. */
async function showForm(defaults: Defaults = {}) {
  Object.defineProperty(URL, 'createObjectURL', { value: () => 'blob:chosen', configurable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: () => undefined, configurable: true });
  onTestFinished(() => {
    Reflect.deleteProperty(URL, 'createObjectURL');
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  });
  const services = testServices();
  const profile = { ...DEFAULT_SETTINGS.profile, nickname: defaults.nickname ?? '' };
  services.bridge.changeSettings({ ...DEFAULT_SETTINGS, profile });
  if (defaults.picture) {
    await services.bridge.profile.setPicture(PNG);
  }
  const stored = await services.bridge.settings.get();
  services.bridge.changeSettings(withLost(stored, defaults.unconfirmed ?? []));
  await services.settings.load();
  services.bridge.servers.join.mockResolvedValue({ ok: true, value: session });
  const on = { joined: vi.fn(), conflict: vi.fn() };
  const way = { kind: 'invitation', link: LINK } as const;
  renderWith(<JoinForm way={way} face={preview()} on={on} />, 'en', services);
  const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Join server' }));
  return { services, on, submit, nickname: screen.getByLabelText('Your nickname') };
}

describe('joining a server', () => {
  it('uses the default nickname and picture for the fields left empty', async () => {
    const { services, on, submit, nickname } = await showForm({ nickname: 'Ana', picture: true });
    expect([(nickname as HTMLInputElement).placeholder, screen.queryByRole('checkbox')]).toEqual([
      'Ana',
      null,
    ]);
    expect(screen.getByText(/to use your default picture/)).toBeDefined();
    submit();
    await waitFor(() =>
      expect(on.joined).toHaveBeenCalledWith(session, { typedNickname: false, makeDefault: false }),
    );
    expect(services.bridge.servers.join).toHaveBeenCalledWith(LINK, 'Ana');
  });

  it('makes the fields filled in the server’s own', async () => {
    const { services, on, submit, nickname } = await showForm({ nickname: 'Ana' });
    fireEvent.change(nickname, { target: { value: ' Bia ' } });
    services.bridge.profile.pickPicture.mockResolvedValue({
      ok: true,
      bytes: PNG,
      type: 'image/png',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a picture…' }));
    const picture = within(screen.getByRole('group', { name: 'Your picture' }));
    await waitFor(() =>
      expect(picture.getByRole('button', { name: 'Use my default picture' })).toBeDefined(),
    );
    expect(document.querySelector('img.join-picture__preview')?.getAttribute('src')).toBe(
      'blob:chosen',
    );
    submit();
    await waitFor(() =>
      expect(on.joined).toHaveBeenCalledWith(session, {
        typedNickname: true,
        makeDefault: false,
        picture: PNG,
      }),
    );
    expect(services.bridge.servers.join).toHaveBeenCalledWith(LINK, 'Bia');
  });

  it('goes back to the default picture when asked', async () => {
    const { services, on, submit } = await showForm({ nickname: 'Ana' });
    services.bridge.profile.pickPicture.mockResolvedValue({
      ok: true,
      bytes: PNG,
      type: 'image/png',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a picture…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use my default picture' }));
    submit();
    await waitFor(() =>
      expect(on.joined).toHaveBeenCalledWith(session, { typedNickname: false, makeDefault: false }),
    );
  });

  it('asks for a nickname when there is no default, and can keep it as the default', async () => {
    const { services, on, submit, nickname } = await showForm();
    submit();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Type a nickname. You have no default nickname to use instead.',
    );
    expect(services.bridge.servers.join).not.toHaveBeenCalled();
    fireEvent.change(nickname, { target: { value: 'Caio' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Also use it as my default nickname' }));
    submit();
    await waitFor(() =>
      expect(on.joined).toHaveBeenCalledWith(session, { typedNickname: true, makeDefault: true }),
    );
  });

  it('offers no default that was lost, and says it is paused', async () => {
    const { on, submit, nickname } = await showForm({
      nickname: 'Ana',
      picture: true,
      unconfirmed: ['nickname', 'picture'],
    });
    expect((nickname as HTMLInputElement).placeholder).toBe('');
    expect(screen.getByText(/default nickname is paused/)).toBeDefined();
    expect(screen.getByText(/default picture is paused/)).toBeDefined();
    expect(screen.queryByRole('img')).toBeNull();
    submit();
    expect(await screen.findByText(/Type a nickname/)).toBeDefined();
    fireEvent.change(nickname, { target: { value: 'Ana' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Also use it as my default nickname' }));
    submit();
    await waitFor(() =>
      expect(on.joined).toHaveBeenCalledWith(session, { typedNickname: true, makeDefault: true }),
    );
  });

  it('lets nothing change while joining', async () => {
    const { services, submit } = await showForm({ nickname: 'Ana' });
    services.bridge.servers.join.mockReturnValue(new Promise(() => {}));
    submit();
    expect(await screen.findByRole('button', { name: 'Joining…' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Choose a picture…' }).matches(':disabled')).toBe(
      true,
    );
  });

  it('says why a picture file was not used', async () => {
    const { services } = await showForm({ nickname: 'Ana' });
    services.bridge.profile.pickPicture.mockResolvedValue({ ok: false, problem: 'notPicture' });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a picture…' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'That file is not a PNG, JPEG or WebP picture.',
    );
  });
});
