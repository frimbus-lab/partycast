import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CaptureSource, PickerApi } from '../../shared/capture';
import type { Locale } from '../../shared/locale';
import { DEFAULT_APPEARANCE } from '../../shared/settings';
import type { PickerProgress } from '../../shared/share-progress';
import { BASE_THEMES } from '../../shared/themes/builtin-files';
import { I18nContext } from '../i18n/context';
import { createTranslator } from '../i18n/translate';
import { PickerPage } from './PickerPage';
import { ARM_DELAY_MS, type PickerShown } from './SharePicker';

const HADES: CaptureSource = {
  id: 'window:7:0',
  name: 'Hades II',
  kind: 'window',
  thumbnail: '',
  icon: '',
};
const EDITOR: CaptureSource = { ...HADES, id: 'window:8:0', name: 'Editor' };

const REQUEST: PickerShown = {
  sources: [HADES],
  audio: 'notAllowed',
  appAudio: 'unsupported',
  quality: 'standard',
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** The picker's bridge, whose progress the test sends as the main process does. */
function fakeBridge() {
  const listeners = new Set<(progress: PickerProgress) => void>();
  return {
    choose: vi.fn<PickerApi['choose']>(() => Promise.resolve()),
    again: vi.fn<PickerApi['again']>(() => Promise.resolve(null)),
    onProgress: vi.fn<PickerApi['onProgress']>((listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    send: (progress: PickerProgress) =>
      act(() => {
        for (const listener of listeners) {
          listener(progress);
        }
      }),
  };
}

function renderPage(locale: Locale = 'en') {
  const bridge = fakeBridge();
  render(
    <I18nContext value={createTranslator(locale)}>
      <PickerPage request={REQUEST} bridge={bridge} />
    </I18nContext>,
  );
  return bridge;
}

const button = (name: string) => screen.getByRole('button', { name });

/** Waits out the arming delay and presses Go live. */
function goLive(name = 'Go live') {
  act(() => vi.advanceTimersByTime(ARM_DELAY_MS));
  fireEvent.click(button(name));
}

describe('the share picker after Go live', () => {
  it('shows the share starting, announced, with Cancel focused, which stops it', () => {
    const bridge = renderPage();
    goLive();
    expect(bridge.choose).toHaveBeenCalledWith({
      sourceId: HADES.id,
      audio: 'none',
      quality: 'standard',
    });
    expect(screen.getByRole('heading', { name: 'Starting your share…' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Starting your share…');
    expect(screen.getByText('Hades II · 8 Mbps · 1080p60')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Go live' })).toBeNull();
    expect(document.activeElement).toBe(button('Cancel'));
    bridge.send({ state: 'starting' });
    fireEvent.click(button('Cancel'));
    expect(bridge.choose).toHaveBeenLastCalledWith(null);
  });

  it('stops the share starting on Escape or Close too', () => {
    const bridge = renderPage();
    goLive();
    fireEvent.keyDown(button('Cancel'), { key: 'Escape' });
    fireEvent.click(button('Close'));
    expect(bridge.choose.mock.calls.slice(1)).toEqual([[null], [null]]);
  });

  it('shows why the share failed as an alert, and focuses Choose again, described by it', () => {
    const bridge = renderPage();
    goLive();
    bridge.send({ state: 'failed', reason: 'sourceGone' });
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Your share didn’t start');
    expect(alert.textContent).toContain('The window you chose closed before it could be shared.');
    const again = button('Choose again');
    expect(document.activeElement).toBe(again);
    const reason = document.getElementById(again.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toMatch(/^The window you chose closed/);
    expect(screen.getByRole('status').textContent).toBe('');
    fireEvent.keyDown(again, { key: 'Escape' });
    expect(bridge.choose).toHaveBeenLastCalledWith(null);
  });

  it('chooses again from the sources listed anew, armed afresh', async () => {
    const bridge = renderPage();
    goLive();
    bridge.send({ state: 'failed', reason: 'denied' });
    const look = { locale: 'en', theme: BASE_THEMES.dark, appearance: DEFAULT_APPEARANCE } as const;
    bridge.again.mockResolvedValueOnce({ ...REQUEST, ...look, sources: [EDITOR] });
    fireEvent.click(button('Choose again'));
    expect(button('Choose again')).toHaveProperty('disabled', true);
    await act(() => Promise.resolve());
    expect(screen.getByRole('radio', { name: 'Editor' })).toBeTruthy();
    expect(button('Go live')).toHaveProperty('disabled', true);
    goLive();
    expect(bridge.choose).toHaveBeenLastCalledWith({
      sourceId: EDITOR.id,
      audio: 'none',
      quality: 'standard',
    });
    expect(screen.getByText('Editor · 8 Mbps · 1080p60')).toBeTruthy();
  });

  it('offers only Close once voice is gone', () => {
    const bridge = renderPage();
    goLive();
    bridge.send({ state: 'failed', reason: 'disconnected' });
    expect(screen.queryByRole('button', { name: 'Choose again' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    const close = screen.getAllByRole('button', { name: 'Close' }).at(-1);
    expect(document.activeElement).toBe(close);
    if (close) {
      fireEvent.click(close);
    }
    expect(bridge.choose).toHaveBeenLastCalledWith(null);
    expect(bridge.again).not.toHaveBeenCalled();
  });

  it('ignores a failure while still choosing, and live while starting', () => {
    const bridge = renderPage();
    bridge.send({ state: 'failed', reason: 'publish' });
    expect(screen.queryByRole('alert')).toBeNull();
    goLive();
    bridge.send({ state: 'live' });
    expect(screen.getByRole('heading', { name: 'Starting your share…' })).toBeTruthy();
  });

  it('says every reason in English and Brazilian Portuguese', () => {
    const reasons = ['denied', 'sourceGone', 'disconnected', 'full', 'publish'] as const;
    const said = new Set<string>();
    for (const locale of ['en', 'pt-BR'] as const) {
      for (const reason of reasons) {
        const bridge = renderPage(locale);
        goLive(locale === 'en' ? 'Go live' : 'Entrar ao vivo');
        bridge.send({ state: 'failed', reason });
        const text = screen.getByRole('alert').textContent ?? '';
        expect(text).not.toContain('voice.picker');
        expect(text.length).toBeGreaterThan(40);
        said.add(text);
        cleanup();
      }
    }
    // Each reason has its own words in each language: none stands in for another.
    expect(said.size).toBe(2 * reasons.length);
  });
});
