import { describe, expect, it } from 'vitest';

import { type MediaActivity, NO_MEDIA, type UpdateStatus } from '../../shared/updates';
import { closeAction, isLive, trayMenu, trayTooltip } from './policy';

const status: UpdateStatus = {
  version: '1.0.0',
  channel: 'stable',
  mode: 'automatic',
  phase: 'idle',
  latest: null,
  checkedAt: null,
  percent: null,
  problem: null,
};
const inVoice: MediaActivity = { ...NO_MEDIA, voice: true, microphone: true };

describe('closing the main window', () => {
  it('hides it in the tray by default', () => {
    expect(closeAction({ quitting: false, closeToTray: true, trayAvailable: true })).toBe('hide');
  });

  it('quits when the person turned the tray off', () => {
    expect(closeAction({ quitting: false, closeToTray: false, trayAvailable: true })).toBe('quit');
  });

  it('closes it while the app quits', () => {
    expect(closeAction({ quitting: true, closeToTray: true, trayAvailable: true })).toBe('close');
  });

  it('never hides it where no tray could bring it back', () => {
    expect(closeAction({ quitting: false, closeToTray: true, trayAvailable: false })).toBe('quit');
  });
});

describe('the tray icon and tooltip', () => {
  it('is live while the microphone, screen or camera is', () => {
    expect(isLive(NO_MEDIA)).toBe(false);
    expect(isLive({ ...NO_MEDIA, voice: true, muted: true })).toBe(false);
    expect(isLive(inVoice)).toBe(true);
    expect(isLive({ ...NO_MEDIA, screen: true })).toBe(true);
    expect(isLive({ ...NO_MEDIA, camera: true })).toBe(true);
  });

  it('names each live medium and a waiting update', () => {
    expect(trayTooltip('en', NO_MEDIA, status)).toBe('PartyCast');
    const everything = { ...inVoice, screen: true, camera: true };
    expect(trayTooltip('en', everything, { ...status, phase: 'ready' })).toBe(
      'PartyCast · Microphone on · Sharing your screen · Camera on · Restart to update',
    );
    expect(trayTooltip('pt-BR', inVoice, status)).toBe('PartyCast · Microfone ligado');
  });
});

describe('the tray menu', () => {
  const ids = (items: ReturnType<typeof trayMenu>) =>
    items.map((item) => (item.kind === 'action' ? item.id : '-'));

  it('opens, checks for updates and quits', () => {
    expect(ids(trayMenu('en', NO_MEDIA, status))).toEqual(['open', '-', 'update', '-', 'quit']);
    expect(trayMenu('en', NO_MEDIA, status)[0]).toEqual({
      kind: 'action',
      id: 'open',
      label: 'Open PartyCast',
    });
  });

  it('mutes and deafens while in voice, checked as they are', () => {
    const menu = trayMenu('en', { ...inVoice, muted: true }, status);
    expect(ids(menu)).toEqual([
      'open',
      '-',
      'toggleMute',
      'toggleDeafen',
      '-',
      'update',
      '-',
      'quit',
    ]);
    expect(menu[2]).toMatchObject({ label: 'Mute', checked: true });
    expect(menu[3]).toMatchObject({ label: 'Deafen', checked: false });
  });

  it('follows the update', () => {
    const item = (change: Partial<UpdateStatus>, locale: 'en' | 'pt-BR' = 'en') =>
      trayMenu(locale, NO_MEDIA, { ...status, ...change }).find(
        (entry) => entry.kind === 'action' && entry.id === 'update',
      );
    expect(item({})).toMatchObject({ label: 'Check for updates', enabled: true });
    expect(item({ phase: 'checking' })).toMatchObject({ enabled: false });
    expect(item({ phase: 'downloading', percent: 42 })).toMatchObject({
      label: 'Downloading update 42%',
      enabled: false,
    });
    expect(item({ phase: 'downloading' })).toMatchObject({ label: 'Downloading update 0%' });
    expect(item({ phase: 'ready' }, 'pt-BR')).toMatchObject({ label: 'Reiniciar para atualizar' });
    expect(item({ phase: 'available', latest: '2.0.0' })).toMatchObject({
      label: 'Update to 2.0.0',
      enabled: true,
    });
    expect(item({ phase: 'available', latest: '2.0.0' }, 'pt-BR')).toMatchObject({
      label: 'Atualizar para a 2.0.0',
    });
    expect(item({ phase: 'available' })).toMatchObject({ label: 'Check for updates' });
    expect(item({ phase: 'installing' })).toMatchObject({ enabled: false });
    expect(item({ mode: 'none' })).toMatchObject({ enabled: false });
    expect(item({ mode: 'unavailable' })).toMatchObject({ enabled: false });
    expect(item({ mode: 'manual' })).toMatchObject({ enabled: true });
  });
});
