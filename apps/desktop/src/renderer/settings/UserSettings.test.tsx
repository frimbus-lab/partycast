import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { MUTE_FOREVER } from '../../shared/notifications';
import { DEFAULT_SETTINGS, type ProfileField, SETTINGS_VERSION } from '../../shared/settings';
import { App } from '../App';
import type { Locale } from '../i18n/translate';
import { withLost } from '../test-support/profile';
import { ORIGIN, preview, testServices } from '../test-support/render';
import { TEST_STATUS } from '../test-support/updates';

const SERVER = {
  origin: ORIGIN,
  fingerprint: preview().fingerprint,
  name: 'Os Amigos',
  addedAt: 0,
};

async function openSettings(locale: Locale = 'en') {
  const services = testServices(locale);
  // As main.tsx does: changes the main process makes arrive as broadcasts.
  await services.settings.load();
  render(<App services={services} />);
  const gear = await screen.findByRole('button', {
    name: /^(User Settings|Configurações de usuário)$/,
  });
  // The first-run screen focuses its link field in an effect, which React may run after
  // the gear appears (it did on Windows CI). Let it, so focusing the gear comes last.
  await waitFor(() => expect(document.activeElement?.id).toBe('invitation-link'));
  gear.focus();
  fireEvent.click(gear);
  const view = await screen.findByRole('dialog');
  return { services, bridge: services.bridge, view, gear };
}

const tab = (name: string) => screen.getByRole('tab', { name });

/** The settings as the main process reports them after losing the default `fields`. */
function lose(services: ReturnType<typeof testServices>, fields: readonly ProfileField[]) {
  const current = services.settings.get();
  const named = { ...current, profile: { ...current.profile, nickname: 'Ana' } };
  return act(async () => services.bridge.changeSettings(withLost(named, fields)));
}

/**
 * Gives the test `URL.createObjectURL`, which jsdom lacks, until the test ends; returns
 * the spy that revokes them.
 */
function stubObjectUrls() {
  const revoke = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', {
    value: () => 'blob:default',
    configurable: true,
  });
  Object.defineProperty(URL, 'revokeObjectURL', { value: revoke, configurable: true });
  onTestFinished(() => {
    Reflect.deleteProperty(URL, 'createObjectURL');
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  });
  return revoke;
}

describe('the User Settings', () => {
  it('open on My Profile with focus on its tab, and Escape returns focus to the gear', async () => {
    const { view, gear } = await openSettings();
    expect(view.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(tab('My Profile'));
    expect(screen.getByRole('heading', { level: 1, name: 'My Profile' })).toBeDefined();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(gear));
  });

  it('open and close with Ctrl+comma, keeping the section shown', async () => {
    const services = testServices();
    render(<App services={services} />);
    await screen.findByRole('heading', { name: 'Got an invitation?' });
    fireEvent.keyDown(window, { key: ',', ctrlKey: true });
    fireEvent.click(tab('Keybinds'));
    fireEvent.keyDown(window, { key: ',', ctrlKey: true });
    expect(tab('Keybinds').getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('show one’s profile first and label the app’s own settings, for sight only', async () => {
    await openSettings();
    const tabs = screen.getByRole('tablist');
    const label = tabs.querySelector('.settings-page__group-label');
    expect(label?.textContent).toBe('App Settings');
    expect(label?.getAttribute('aria-hidden')).toBe('true');
    expect(label?.nextElementSibling).toBe(tab('Appearance'));
    expect(within(tabs).getAllByRole('tab')).toHaveLength(10);
    expect(tab('My Profile').nextElementSibling).toBe(tab('Devices'));
    expect(tab('My Profile').querySelector('svg')).not.toBeNull();
  });

  it('show the Window and Updates sections', async () => {
    await openSettings();
    fireEvent.click(tab('Window'));
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(tab('Window').id);
    fireEvent.click(tab('Updates'));
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(tab('Updates').id);
  });

  it('move between sections with the arrows, Home and End', async () => {
    await openSettings();
    const tabs = screen.getByRole('tablist');
    fireEvent.keyDown(tabs, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(tab('Devices'));
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(tab('Devices').id);
    fireEvent.keyDown(tabs, { key: 'End' });
    expect(tab('Advanced').getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tabs, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(tab('My Profile'));
    fireEvent.keyDown(tabs, { key: 'x' });
    expect(document.activeElement).toBe(tab('My Profile'));
  });

  it('keep the rest of the app out of reach while open', async () => {
    const { view } = await openSettings();
    const main = document.querySelector('.app__main');
    const shortcuts = within(screen.getByRole('banner')).getByRole('button', {
      name: 'Keyboard shortcuts',
    });
    expect(main?.hasAttribute('inert')).toBe(true);
    // Tab cannot leave the modal view for the title bar's controls either.
    expect(shortcuts.hasAttribute('inert')).toBe(true);
    fireEvent.click(within(view).getByRole('button', { name: 'Close settings' }));
    expect(main?.hasAttribute('inert')).toBe(false);
    expect(shortcuts.hasAttribute('inert')).toBe(false);
  });

  it('speak Brazilian Portuguese', async () => {
    await openSettings('pt-BR');
    expect(screen.getByRole('heading', { level: 1, name: 'Meu perfil' })).toBeDefined();
    expect(tab('Voz e vídeo')).toBeDefined();
  });
});

describe('My Profile', () => {
  it('saves a default nickname as joining would send it', async () => {
    const { bridge } = await openSettings();
    fireEvent.change(screen.getByLabelText('Default nickname'), { target: { value: '  Ana  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved.')).toBeDefined();
    expect(bridge.profile.setNickname).toHaveBeenCalledWith('Ana');
    expect((screen.getByLabelText('Default nickname') as HTMLInputElement).value).toBe('Ana');
    expect(document.querySelector('.profile-settings__initials')?.textContent).toBe('A');
  });

  it('explains a nickname it cannot use, and clears the default when emptied', async () => {
    const { bridge } = await openSettings();
    const field = screen.getByLabelText('Default nickname');
    fireEvent.change(field, { target: { value: 'a'.repeat(40) } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Use at most 32 characters; this nickname has 40.',
    );
    expect(bridge.profile.setNickname).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bridge.profile.setNickname).toHaveBeenCalledWith(''));
  });

  it('says when the nickname was not saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { bridge } = await openSettings();
    bridge.profile.setNickname.mockRejectedValueOnce(new Error('disk full'));
    fireEvent.change(screen.getByLabelText('Default nickname'), { target: { value: 'Ana' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The nickname was not saved. Try again.',
    );
  });

  it('sets the default picture from a file, cropped, and removes it', async () => {
    const revoke = stubObjectUrls();
    const { bridge, services } = await openSettings();
    // As main.tsx does: the picture changes arrive from the main process.
    await act(() => services.settings.load());
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    bridge.profile.pickPicture.mockResolvedValue({ ok: true, bytes: png, type: 'image/png' });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a picture…' }));
    const preview = await screen.findByRole('img', { name: 'Profile picture' });
    expect(preview.getAttribute('src')).toBe('blob:default');
    expect(services.crop).toHaveBeenCalledWith(png, 'image/png');
    expect(bridge.profile.setPicture).toHaveBeenCalledWith(png);
    fireEvent.click(screen.getByRole('button', { name: 'Remove picture' }));
    await waitFor(() => expect(screen.queryByRole('img', { name: 'Profile picture' })).toBeNull());
    expect(screen.queryByRole('button', { name: 'Remove picture' })).toBeNull();
    expect(revoke).toHaveBeenCalledWith('blob:default');
  });

  it('says a picture is too large when the crop finds it so', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { bridge, services } = await openSettings();
    bridge.profile.pickPicture.mockResolvedValue({ ok: true, bytes: new Uint8Array(1), type: 'x' });
    vi.mocked(services.crop).mockRejectedValue(new RangeError('The picture is too large'));
    fireEvent.click(screen.getByRole('button', { name: 'Choose a picture…' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/^That picture is too large/);
  });

  it('says why a picture file was not used', async () => {
    const { bridge } = await openSettings();
    bridge.profile.pickPicture.mockResolvedValue({ ok: false, problem: 'notPicture' });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a picture…' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'That file is not a PNG, JPEG or WebP picture.',
    );
    bridge.profile.pickPicture.mockResolvedValue({ ok: false, problem: 'cancelled' });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a picture…' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(bridge.profile.setPicture).not.toHaveBeenCalled();
  });
});

describe('a default profile that was lost', () => {
  it('names the fields lost, and keeps them as they are for every server', async () => {
    const { bridge, services } = await openSettings();
    await lose(services, ['nickname', 'picture']);
    const notice = await screen.findByText(/could not read your default nickname and picture/);
    expect(notice).toBeDefined();
    // What stands in for each is empty: keeping it is keeping none, and says so.
    expect(screen.getByText(/You have no default nickname now/)).toBeDefined();
    expect(
      screen.getByText(/servers that use your default picture will stop showing/),
    ).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Change nickname' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Default nickname'));
    fireEvent.click(screen.getByRole('button', { name: 'Keep these and use them everywhere' }));
    await waitFor(() => expect(screen.queryByText(/could not read your default/)).toBeNull());
    expect(bridge.profile.confirm).toHaveBeenCalledWith(['nickname', 'picture']);
  });

  it('keeps naming a lost picture once only the nickname is saved', async () => {
    const { bridge, services } = await openSettings();
    await lose(services, ['picture']);
    expect(await screen.findByText(/could not read your default picture/)).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Change nickname' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved.')).toBeDefined();
    expect(services.settings.get().profile.unconfirmed).toEqual(['picture']);
    bridge.profile.confirm.mockRejectedValueOnce(new Error('disk full'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Keep it and use it everywhere' }));
    expect(await screen.findByText('Your default profile was not kept. Try again.')).toBeDefined();
  });
});

describe('the other sections', () => {
  it('say when a theme or language change fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { bridge } = await openSettings();
    bridge.settings.change.mockRejectedValue(new Error('refused'));
    fireEvent.click(tab('Appearance'));
    fireEvent.click(screen.getByRole('radio', { name: 'PartyCast Light' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The appearance was not changed. Try again.',
    );
    fireEvent.click(tab('Language'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Language' }), {
      target: { value: 'pt-BR' },
    });
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The language was not changed. Try again.',
    );
  });

  it('list the keyboard shortcuts, read-only', async () => {
    await openSettings();
    fireEvent.click(tab('Keybinds'));
    const panel = screen.getByRole('tabpanel');
    expect(panel.textContent).toContain('Open the User SettingsCtrl,');
    expect(within(panel).queryByRole('textbox')).toBeNull();
  });

  it('open the logs folder and show the app version, with the settings format below it', async () => {
    const { bridge, services } = await openSettings();
    await act(() => services.updates.load());
    fireEvent.click(tab('Advanced'));
    const about = screen.getByRole('region', { name: 'About PartyCast' });
    expect(within(about).getByRole('term').textContent).toBe('Version');
    expect(within(about).getByRole('definition').textContent).toBe(TEST_STATUS.version);
    expect(about.textContent).toContain(`Settings file format: version ${SETTINGS_VERSION}`);
    bridge.app.openLogs.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Open logs folder' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The logs folder could not be opened.',
    );
    bridge.app.openLogs.mockRejectedValueOnce(new Error('no file manager'));
    fireEvent.click(screen.getByRole('button', { name: 'Open logs folder' }));
    await waitFor(() => expect(bridge.app.openLogs).toHaveBeenCalledTimes(2));
    bridge.app.openLogs.mockResolvedValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: 'Open logs folder' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

describe('Notifications', () => {
  it('ask for a server to be joined first', async () => {
    await openSettings();
    fireEvent.click(tab('Notifications'));
    expect(screen.getByText('Join a server to choose how it notifies you.')).toBeDefined();
  });

  it('set each server’s level, and lift its mute', async () => {
    const services = testServices();
    const { bridge } = services;
    bridge.servers.list.mockResolvedValue([SERVER]);
    bridge.notifications.settings.mockResolvedValue({
      servers: { [ORIGIN]: { muteUntil: MUTE_FOREVER, channels: {} } },
    });
    render(<App services={services} />);
    await screen.findByRole('heading', { name: 'Os Amigos', level: 1 });
    await act(() => services.notificationSettings.load());
    act(() => services.overlays.openSettings('notifications'));
    const level = screen.getByRole('combobox', { name: 'Notifications for Os Amigos' });
    expect((level as HTMLSelectElement).value).toBe('mentions');
    fireEvent.change(level, { target: { value: 'all' } });
    expect(bridge.notifications.update).toHaveBeenCalledWith({
      scope: { origin: ORIGIN },
      level: 'all',
    });
    expect(screen.getByText(/Muted until you turn it back on/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Unmute' }));
    await waitFor(() => expect(screen.queryByText(/Muted until/)).toBeNull());
  });

  it('show when a timed mute ends', async () => {
    const services = testServices();
    const { bridge, clock } = services;
    bridge.servers.list.mockResolvedValue([SERVER]);
    bridge.notifications.settings.mockResolvedValue({
      servers: { [ORIGIN]: { muteUntil: clock.now() + 60_000, channels: {} } },
    });
    render(<App services={services} />);
    await screen.findByRole('heading', { name: 'Os Amigos', level: 1 });
    await act(() => services.notificationSettings.load());
    act(() => services.overlays.openSettings('notifications'));
    expect(screen.getByText(/^Muted until /)).toBeDefined();
  });
});

describe('the default nickname', () => {
  it('stands in for the nickname left empty when joining', async () => {
    const services = testServices();
    services.bridge.changeSettings({
      ...DEFAULT_SETTINGS,
      profile: { ...DEFAULT_SETTINGS.profile, nickname: 'Ana' },
    });
    await services.settings.load();
    services.bridge.servers.inspect.mockResolvedValue({ ok: true, value: preview() });
    render(<App services={services} />);
    fireEvent.change(await screen.findByLabelText('Invitation link'), {
      target: { value: `${ORIGIN}/i/x#${preview().fingerprint}` },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const nickname = (await screen.findByLabelText('Your nickname')) as HTMLInputElement;
    expect([nickname.value, nickname.placeholder]).toEqual(['', 'Ana']);
    expect(screen.getByText(/use your default nickname, Ana/)).toBeDefined();
  });
});
