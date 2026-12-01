import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { UpdateStatus } from '../../shared/updates';
import { createTranslator } from '../i18n/translate';
import { renderWith, testServices } from '../test-support/render';
import { TEST_STATUS } from '../test-support/updates';
import { nextStep } from './UpdateActions';
import { statusLine, UpdatesSection } from './UpdatesSection';

async function showSection(status: Partial<UpdateStatus> = {}, locale: 'en' | 'pt-BR' = 'en') {
  const services = testServices(locale);
  services.bridge.updates.status.mockResolvedValue({ ...TEST_STATUS, ...status });
  await services.updates.load();
  renderWith(<UpdatesSection />, locale, services);
  return services;
}

const t = createTranslator('en').t;
const line = (change: Partial<UpdateStatus>) => statusLine(t, { ...TEST_STATUS, ...change });

describe('the Updates section', () => {
  it('shows the version, the channel and the last check', async () => {
    await showSection();
    expect(screen.getByText('1.4.0')).toBeDefined();
    expect(screen.getByText('Stable')).toBeDefined();
    expect(screen.getByText(/Nov 27, 2026/)).toBeDefined();
    expect(screen.getByText('PartyCast is up to date.')).toBeDefined();
  });

  it('says it never checked yet', async () => {
    await showSection({ checkedAt: null, phase: 'idle' });
    expect(screen.getByText('Not yet')).toBeDefined();
  });

  it('checks for updates', async () => {
    const services = await showSection();
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }));
    await waitFor(() => expect(services.bridge.updates.check).toHaveBeenCalledOnce());
  });

  it('offers a newer version with its release notes, and updates at a click', async () => {
    const services = await showSection({ phase: 'available', latest: '2.0.0' });
    expect(screen.getByText('Version 2.0.0 is available.')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Release notes on GitHub' }));
    expect(services.bridge.updates.openReleaseNotes).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Update' }));
    expect(services.bridge.updates.update).toHaveBeenCalledOnce();
  });

  it('follows a download to "Restart to update"', async () => {
    const services = await showSection({ phase: 'available', latest: '2.0.0' });
    act(() =>
      services.bridge.changeUpdates({
        ...TEST_STATUS,
        phase: 'downloading',
        latest: '2.0.0',
        percent: 42,
      }),
    );
    expect(screen.getByText('Downloading version 2.0.0… 42%')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Check for updates' }).hasAttribute('disabled')).toBe(
      true,
    );
    act(() => services.bridge.changeUpdates({ ...TEST_STATUS, phase: 'ready', latest: '2.0.0' }));
    expect(screen.getByRole('button', { name: 'Restart to update' })).toBeDefined();
  });

  it('turns automatic updates off and on', async () => {
    const services = await showSection();
    const box = screen.getByRole('switch', { name: 'Update automatically' });
    expect((box as HTMLInputElement).checked).toBe(true);
    fireEvent.click(box);
    await waitFor(() =>
      expect(services.bridge.settings.change).toHaveBeenCalledWith({
        updates: { automatic: false },
      }),
    );
  });

  it('on macOS, offers the release page instead of installing', async () => {
    await showSection({ mode: 'manual', phase: 'available', latest: '2.0.0' });
    expect(screen.getByRole('button', { name: 'Download' })).toBeDefined();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(
      screen.getByText(/On macOS, PartyCast tells you when a new version is out/),
    ).toBeDefined();
  });

  it('from a Linux package, offers the release page and leaves installing to the package manager', async () => {
    const services = await showSection({ mode: 'package', phase: 'available', latest: '2.0.0' });
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByText(/installed with your package manager/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(services.bridge.updates.update).toHaveBeenCalledOnce();
  });

  it('offers the releases page where the app cannot even check', async () => {
    const services = await showSection({ mode: 'unavailable', phase: 'idle' });
    expect(screen.getByText(/This copy of PartyCast cannot check for updates/)).toBeDefined();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check for updates' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open the releases page' }));
    expect(services.bridge.updates.openReleaseNotes).toHaveBeenCalledOnce();
  });

  it('says an install failed, and offers the restart again', async () => {
    await showSection({ phase: 'ready', latest: '2.0.0', problem: 'install' });
    expect(screen.getByText(/Version 2.0.0 could not be installed/)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Restart to update' })).toBeDefined();
  });

  it('is off in development builds', async () => {
    await showSection({ mode: 'none', phase: 'idle' });
    expect(screen.getByText('Updates are off in development builds.')).toBeDefined();
    expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Check for updates' }).hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('speaks Brazilian Portuguese', async () => {
    await showSection({ phase: 'available', latest: '2.0.0' }, 'pt-BR');
    expect(screen.getByText('A versão 2.0.0 está disponível.')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Atualizar' })).toBeDefined();
  });
});

describe('the update status line', () => {
  it('says where the update stands', () => {
    expect(line({ phase: 'checking' })).toBe('Checking for updates…');
    expect(line({ phase: 'downloading', latest: '2.0.0', percent: null })).toBe(
      'Downloading version 2.0.0… 0%',
    );
    expect(line({ phase: 'installing' })).toBe('Installing the update…');
    expect(line({ phase: 'idle' })).toBe('');
    expect(line({ phase: 'idle', problem: 'check' })).toMatch(/could not check/);
    expect(line({ phase: 'available', latest: '2.0.0', problem: 'download' })).toMatch(
      /could not be downloaded/,
    );
    expect(line({ phase: 'ready', latest: '2.0.0' })).toMatch(/^Version 2.0.0 is ready/);
  });

  it('names the next step', () => {
    expect(nextStep({ ...TEST_STATUS, phase: 'upToDate' })).toBeUndefined();
    expect(nextStep({ ...TEST_STATUS, phase: 'available' })).toBe('updates.update');
    expect(nextStep({ ...TEST_STATUS, phase: 'available', mode: 'manual' })).toBe(
      'updates.download',
    );
    expect(nextStep({ ...TEST_STATUS, phase: 'ready' })).toBe('updates.restart');
  });
});
