import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { settle } from '../test-support/chat';
import { joinLounge, panel, voiceView } from '../test-support/lounge';
import { BlurUnavailable } from './blur/blur';

const dock = () => within(voiceView().getByRole('group', { name: 'Voice controls' }));

/** Opens the camera's menu in the dock, after listing `cameras`. */
async function cameraMenu() {
  fireEvent.click(dock().getByRole('button', { name: 'Choose a camera' }));
  await settle();
  return within(screen.getByRole('menu', { name: 'Choose a camera' }));
}

describe('background blur in voice (ADR 0037)', () => {
  it('turns on and off from the camera’s menu in the dock, blurring the camera', async () => {
    const { services, room } = await joinLounge();
    services.media.plug([{ kind: 'camera', deviceId: 'cam1', label: 'Webcam' }]);
    fireEvent.click(panel().getByRole('button', { name: 'Turn on camera' }));
    await settle();
    expect(room.setCamera).toHaveBeenLastCalledWith('default', false);
    const menu = await cameraMenu();
    expect(menu.getByRole('menuitemradio', { name: 'Webcam' })).toBeTruthy();
    const blur = menu.getByRole('menuitemcheckbox', { name: 'Blur background' });
    expect(blur.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(blur);
    await settle();
    expect(services.settings.get().voice.cameraBlur).toBe(true);
    expect(room.setCamera).toHaveBeenLastCalledWith('default', true);
    const again = await cameraMenu();
    fireEvent.click(
      again.getByRole('menuitemcheckbox', { name: 'Blur background', checked: true }),
    );
    await settle();
    expect(services.settings.get().voice.cameraBlur).toBe(false);
  });

  it('has no camera menu without the token’s camera source', async () => {
    await joinLounge({
      answer: ({ path }) =>
        path === '/channels/5/voice-token'
          ? {
              status: 200,
              body: { token: 'lk', expiresAt: 2 ** 40, identity: '1', sources: ['microphone'] },
            }
          : undefined,
    });
    expect(dock().queryByRole('button', { name: 'Choose a camera' })).toBeNull();
  });

  it('says why the camera stayed off, and turns blur off for the member to try again', async () => {
    const { services, room } = await joinLounge();
    await services.settings.change({
      voice: { ...services.settings.get().voice, cameraBlur: true },
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    room.cameraResult = () => Promise.reject(new BlurUnavailable('no WebGL'));
    fireEvent.click(panel().getByRole('button', { name: 'Turn on camera' }));
    await settle();
    const alert = within(panel().getByRole('alert'));
    expect(
      alert.getByText(/couldn’t start on this computer, so your camera stayed off/),
    ).toBeTruthy();
    fireEvent.click(alert.getByRole('button', { name: 'Turn off blur' }));
    await settle();
    expect(services.settings.get().voice.cameraBlur).toBe(false);
    expect(panel().queryByRole('alert')).toBeNull();
    expect(panel().getByRole('button', { name: 'Turn on camera' })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('says calmly while blur cannot keep up, beside the preview', async () => {
    const { room } = await joinLounge();
    fireEvent.click(panel().getByRole('button', { name: 'Turn on camera' }));
    await settle();
    const note = () => panel().getAllByRole('status').at(-1)?.textContent;
    expect(note()).toBe('');
    await act(async () => room.events.blurSlow(true));
    expect(note()).toContain('Blur can’t keep up on this computer');
    await act(async () => room.events.blurSlow(false));
    expect(note()).toBe('');
  });

  it('says so when blur stops working mid-call', async () => {
    const { room } = await joinLounge();
    fireEvent.click(panel().getByRole('button', { name: 'Turn on camera' }));
    await settle();
    await act(async () => room.events.blurFailed());
    await settle();
    const alert = within(panel().getByRole('alert'));
    expect(alert.getByText(/stopped working, so your camera was turned off/)).toBeTruthy();
    expect(alert.getByRole('button', { name: 'Turn off blur' })).toBeTruthy();
  });

  it('keeps blur as it was when the setting cannot be stored', async () => {
    const { services, room } = await joinLounge();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(services.settings, 'changeFrom').mockRejectedValue(new Error('disk full'));
    const menu = await cameraMenu();
    fireEvent.click(menu.getByRole('menuitemcheckbox', { name: 'Blur background' }));
    await settle();
    expect(error).toHaveBeenCalledWith('Could not change background blur', expect.any(Error));
    fireEvent.click(panel().getByRole('button', { name: 'Turn on camera' }));
    await settle();
    await act(async () => room.events.blurFailed());
    fireEvent.click(panel().getByRole('button', { name: 'Turn off blur' }));
    await settle();
    expect(error).toHaveBeenCalledWith('Could not turn off background blur', expect.any(Error));
    expect(services.settings.get().voice.cameraBlur).toBe(false);
  });
});
