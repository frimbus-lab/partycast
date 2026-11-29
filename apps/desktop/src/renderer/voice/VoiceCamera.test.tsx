import { build } from '@partycast/testing';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TitleBar } from '../app/TitleBar';
import { type ChatFixture, connectChat, settle } from '../test-support/chat';
import { described } from '../test-support/described';
import { renderWith } from '../test-support/render';

const LOUNGE = build('Channel', { id: 5, name: 'Lounge', kind: 'voice', position: 1 });
const BRUNO_ON_CAMERA = {
  memberId: 2,
  channelId: 5,
  selfMute: false,
  selfDeaf: false,
  video: true,
  screen: false,
};

async function inLounge(fixture: ChatFixture = {}, sources = ['microphone', 'camera']) {
  const general = build('Channel', { id: 1, name: 'general', kind: 'text', position: 0 });
  const chat = await connectChat({
    channels: [general, LOUNGE],
    media: ['voice', 'camera'],
    voice: [BRUNO_ON_CAMERA],
    answer: ({ path }) =>
      path === '/channels/5/voice-token'
        ? { status: 200, body: { token: 'lk', expiresAt: 2 ** 40, identity: '1', sources } }
        : undefined,
    ...fixture,
  });
  fireEvent.click(screen.getByRole('button', { name: /^Join Lounge/ }));
  await settle();
  return { ...chat, room: chat.services.rooms.last };
}

const panel = () => within(screen.getByRole('region', { name: 'Voice' }));

describe('the camera from the voice panel', () => {
  it('turns on only when clicked, shows a mirrored preview, and turns off', async () => {
    const { room } = await inLounge();
    expect(room.setCamera).not.toHaveBeenCalled();
    fireEvent.click(panel().getByRole('button', { name: 'Turn on camera' }));
    await settle();
    expect(room.camera).toBe('default');
    const preview = panel().getByLabelText('Your camera');
    expect(room.previews.has(preview as HTMLVideoElement)).toBe(true);
    const toggle = panel().getByRole('button', { name: 'Turn on camera' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(described(toggle)).toBe('Turn off camera');
    fireEvent.click(toggle);
    await settle();
    expect(room.setCamera).toHaveBeenLastCalledWith(undefined);
    expect(panel().queryByLabelText('Your camera')).toBeNull();
  });

  it('is not offered without the token’s camera source', async () => {
    await inLounge({}, ['microphone']);
    expect(panel().queryByRole('button', { name: 'Turn on camera' })).toBeNull();
  });

  it('shows the camera and its Stop in the title bar', async () => {
    const { services, room } = await inLounge();
    fireEvent.click(panel().getByRole('button', { name: 'Turn on camera' }));
    await settle();
    const { container } = renderWith(<TitleBar mac={false} inert />, 'en', services);
    const bar = within(container);
    expect(bar.getByText('Camera on')).toBeTruthy();
    fireEvent.click(bar.getByRole('button', { name: 'Turn off camera' }));
    await settle();
    expect(room.setCamera).toHaveBeenLastCalledWith(undefined);
    expect(bar.queryByText('Camera on')).toBeNull();
  });

  it('keeps showing a camera turned off while it opens, until it is released', async () => {
    const { services, room } = await inLounge();
    let opened: () => void = () => undefined;
    room.cameraResult = () => new Promise((resolve) => (opened = resolve));
    fireEvent.click(panel().getByRole('button', { name: 'Turn on camera' }));
    await act(async () => undefined);
    const { container } = renderWith(<TitleBar mac={false} inert />, 'en', services);
    const bar = within(container);
    expect(bar.getByText('Turning on your camera…')).toBeTruthy();
    fireEvent.click(bar.getByRole('button', { name: 'Turn off camera' }));
    expect(bar.getByText('Turning off your camera…')).toBeTruthy();
    expect(bar.queryByRole('button', { name: 'Turn off camera' })).toBeNull();
    expect(panel().getByRole('button', { name: 'Turn on camera' })).toHaveProperty(
      'disabled',
      true,
    );
    await act(async () => opened());
    await settle();
    expect(bar.queryByText(/your camera/)).toBeNull();
    expect(room.setCamera).toHaveBeenLastCalledWith(undefined);
  });

  it('says why it turned off when voice reconnected', async () => {
    const { room } = await inLounge();
    fireEvent.click(panel().getByRole('button', { name: 'Turn on camera' }));
    await settle();
    await act(async () => room.events.state('reconnecting'));
    expect(screen.getByRole('alert').textContent).toContain(
      'Your camera turned off while voice reconnected.',
    );
  });
});
