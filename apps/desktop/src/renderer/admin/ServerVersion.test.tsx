import { build } from '@partycast/testing';
import { fireEvent, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { settle } from '../test-support/chat';
import { connectSettings, openSettings } from '../test-support/settings';
import { UPDATE_GUIDE_URL } from './releases';

const NOTES = 'https://github.com/frimbus-lab/partycast/releases/tag/v0.3.0';

/** Ana's server settings on a server that reports `fields` as its version. */
async function settingsWith(fields: Parameters<typeof build<'ServerVersion'>>[1]) {
  const version = build('ServerVersion', { current: '0.2.0', checkedAt: undefined, ...fields });
  const chat = await connectSettings({ invitations: [], audit: [], version });
  const dialog = openSettings();
  await settle();
  return { ...chat, dialog };
}

describe('the server version in the settings', () => {
  it('shows the version the server runs, without an update when there is none', async () => {
    const { dialog } = await settingsWith({ latest: '0.2.0', updateAvailable: false });
    expect(within(dialog).getByText('Server version 0.2.0')).toBeDefined();
    expect(within(dialog).queryByRole('status')).toBeNull();
  });

  it('offers the release notes and the update guide for a newer release', async () => {
    const { dialog, services } = await settingsWith({ latest: '0.3.0', updateAvailable: true });
    const note = within(dialog).getByRole('status');
    expect(note.textContent).toContain('Version 0.3.0 is available.');
    fireEvent.click(within(note).getByRole('button', { name: 'Release notes' }));
    fireEvent.click(within(note).getByRole('button', { name: 'How to update' }));
    expect(services.bridge.app.openExternal.mock.calls).toEqual([[NOTES], [UPDATE_GUIDE_URL]]);
  });

  it('offers no link for a version it cannot vouch for', async () => {
    const latest = '0.3.0/../../elsewhere';
    const { dialog } = await settingsWith({ latest, updateAvailable: true });
    expect(within(dialog).getByText('Server version 0.2.0')).toBeDefined();
    expect(within(dialog).queryByRole('status')).toBeNull();
  });

  it('shows nothing from a server that predates the version endpoint', async () => {
    await connectSettings();
    const dialog = openSettings();
    await settle();
    expect(within(dialog).queryByText(/^Server version/)).toBeNull();
    expect(within(dialog).getByRole('tab', { name: 'Members' })).toBeDefined();
  });
});
