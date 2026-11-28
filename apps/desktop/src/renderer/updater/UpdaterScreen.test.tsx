import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { UpdateStatus } from '../../shared/updates';
import { I18nContext } from '../i18n/context';
import { createTranslator } from '../i18n/translate';
import { TEST_STATUS } from '../test-support/updates';
import { UpdaterScreen } from './UpdaterScreen';

const skip = vi.fn();

function showScreen(locale: 'en' | 'pt-BR' = 'en') {
  let push: (status: UpdateStatus) => void = () => undefined;
  const onStatus = (listener: (status: UpdateStatus) => void) => {
    push = listener;
    return () => undefined;
  };
  render(
    <I18nContext value={createTranslator(locale)}>
      <UpdaterScreen
        initial={{ ...TEST_STATUS, phase: 'checking' }}
        onStatus={onStatus}
        skip={skip}
      />
    </I18nContext>,
  );
  return (change: Partial<UpdateStatus>) => act(() => push({ ...TEST_STATUS, ...change }));
}

describe('the updater window', () => {
  it('checks, downloads with a bar, then installs', () => {
    const change = showScreen();
    expect(screen.getByRole('status').textContent).toBe('Checking for updates…');
    change({ phase: 'downloading', percent: 42 });
    expect(screen.getByRole('status').textContent).toBe('Downloading update 42%');
    expect((screen.getByRole('progressbar') as HTMLProgressElement).value).toBe(42);
    fireEvent.click(screen.getByRole('button', { name: 'Open now, update later' }));
    expect(skip).toHaveBeenCalledOnce();
    change({ phase: 'downloading', percent: null });
    expect(screen.getByRole('status').textContent).toBe('Downloading update 0%');
    change({ phase: 'installing' });
    expect(screen.getByRole('status').textContent).toBe('Installing…');
    expect(screen.queryByRole('button')).toBeNull();
    change({ phase: 'ready' });
    expect(screen.getByRole('status').textContent).toBe('Installing…');
  });

  it('says the app is starting once there is nothing to install', () => {
    const change = showScreen('pt-BR');
    change({ phase: 'upToDate' });
    expect(screen.getByRole('status').textContent).toBe('Iniciando o PartyCast…');
    change({ phase: 'idle' });
    expect(screen.getByRole('status').textContent).toBe('Procurando atualizações…');
  });
});
