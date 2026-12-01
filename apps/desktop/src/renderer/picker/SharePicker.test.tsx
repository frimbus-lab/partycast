import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CaptureSource, PickerRequest } from '../../shared/capture';
import { I18nContext } from '../i18n/context';
import { createTranslator } from '../i18n/translate';
import { ARM_DELAY_MS, SharePicker } from './SharePicker';

const SOURCES: CaptureSource[] = [
  {
    id: 'screen:0:0',
    name: 'Entire screen',
    kind: 'screen',
    thumbnail: 'data:image/png;base64,AA==',
    icon: '',
  },
  {
    id: 'window:7:0',
    name: 'Hades II',
    kind: 'window',
    thumbnail: '',
    icon: 'data:image/png;base64,AA==',
  },
  { id: 'window:8:0', name: 'Editor', kind: 'window', thumbnail: '', icon: '' },
];

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Renders the picker; `armed` waits out the delay before it takes a choice. */
function renderPicker(
  request: Partial<Pick<PickerRequest, 'sources' | 'audio' | 'appAudio' | 'quality'>> = {},
  armed = true,
) {
  const choose = vi.fn();
  render(
    <I18nContext value={createTranslator('en')}>
      <SharePicker
        request={{
          sources: SOURCES,
          audio: 'available',
          appAudio: 'unsupported',
          quality: 'standard',
          ...request,
        }}
        choose={choose}
      />
    </I18nContext>,
  );
  if (armed) {
    act(() => vi.advanceTimersByTime(ARM_DELAY_MS));
  }
  return choose;
}

const tab = (name: RegExp) => screen.getByRole('tab', { name });

describe('SharePicker', () => {
  it('opens at the windows, with how many of each kind, and switches with the arrows', () => {
    renderPicker();
    expect(tab(/^Windows/).getAttribute('aria-selected')).toBe('true');
    expect(tab(/^Windows/).textContent).toContain('2');
    expect(tab(/^Screens/).textContent).toContain('1');
    expect(screen.getByRole('radiogroup', { name: 'Windows' })).toBeTruthy();
    fireEvent.keyDown(tab(/^Windows/), { key: 'ArrowRight' });
    expect(tab(/^Screens/).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab(/^Screens/));
    expect(screen.getByRole('radio', { name: 'Entire screen' })).toBeTruthy();
    fireEvent.keyDown(tab(/^Screens/), { key: 'ArrowRight' });
    expect(tab(/^Windows/).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tab(/^Windows/), { key: 'End' });
    expect(document.activeElement).toBe(tab(/^Screens/));
    fireEvent.keyDown(tab(/^Screens/), { key: 'Home' });
    expect(document.activeElement).toBe(tab(/^Windows/));
    fireEvent.keyDown(tab(/^Windows/), { key: 'ArrowLeft' });
    expect(tab(/^Screens/).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tab(/^Screens/), { key: 'a' });
    expect(tab(/^Screens/).getAttribute('aria-selected')).toBe('true');
  });

  it('opens at the screens when there is no window', () => {
    renderPicker({ sources: SOURCES.filter((source) => source.kind === 'screen') });
    expect(screen.getByRole('radiogroup', { name: 'Screens' })).toBeTruthy();
    fireEvent.click(tab(/^Windows/));
    expect(screen.getByText('Nothing of this kind to share.')).toBeTruthy();
  });

  it('starts at the first window, the system’s sound and the last quality', () => {
    const choose = renderPicker({ quality: 'high' });
    expect(screen.getByRole('radio', { name: 'Hades II' })).toHaveProperty('checked', true);
    expect(screen.getByRole('radio', { name: /^Full system sound/ })).toHaveProperty(
      'checked',
      true,
    );
    expect(screen.getByRole('radio', { name: /^High/ })).toHaveProperty('checked', true);
    expect(screen.getByText('Hades II · 12 Mbps · 1080p60')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Go live' }));
    expect(choose).toHaveBeenCalledWith({
      sourceId: 'window:7:0',
      audio: 'system',
      quality: 'high',
    });
  });

  it('goes live with the source, sound and quality chosen, summed up first', () => {
    const choose = renderPicker();
    fireEvent.click(screen.getByRole('radio', { name: 'Editor' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Don’t share sound/ }));
    fireEvent.click(screen.getByRole('radio', { name: /^Maximum/ }));
    expect(screen.getByText('Editor · 20 Mbps · 1080p60')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Go live' }));
    expect(choose).toHaveBeenCalledWith({
      sourceId: 'window:8:0',
      audio: 'none',
      quality: 'highest',
    });
  });

  it('goes live only with a source on the tab shown', () => {
    const choose = renderPicker();
    fireEvent.click(tab(/^Screens/));
    const live = screen.getByRole('button', { name: 'Go live' });
    expect(live).toHaveProperty('disabled', true);
    fireEvent.click(live);
    expect(choose).not.toHaveBeenCalled();
    fireEvent.click(tab(/^Windows/));
    fireEvent.click(screen.getByRole('button', { name: 'Go live' }));
    expect(choose).toHaveBeenCalledWith({
      sourceId: 'window:7:0',
      audio: 'system',
      quality: 'standard',
    });
  });

  it('prices each preset in upload', () => {
    renderPicker();
    expect(screen.getByRole('radio', { name: /^Balanced/ }).closest('label')?.textContent).toBe(
      'Balanced8 Mbpsthe baseline · ~3.6\u00a0GB/h up',
    );
    expect(screen.getByRole('radio', { name: /^Maximum/ }).closest('label')?.textContent).toContain(
      'needs ~25\u00a0Mbps upload · ~9\u00a0GB/h up',
    );
  });

  it('shares on a double click, and nothing on Cancel, Close or Escape', () => {
    const choose = renderPicker();
    fireEvent.click(screen.getByText('Editor'));
    fireEvent.doubleClick(screen.getByText('Editor'));
    expect(choose).toHaveBeenLastCalledWith({
      sourceId: 'window:8:0',
      audio: 'system',
      quality: 'standard',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(choose).toHaveBeenLastCalledWith(null);
    choose.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(choose).toHaveBeenLastCalledWith(null);
    choose.mockClear();
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Editor' }), { key: 'Escape' });
    expect(choose).toHaveBeenCalledWith(null);
  });

  it('keeps system sound, disabled with the reason, where it cannot be shared', () => {
    renderPicker({ audio: 'unsupported' });
    const system = screen.getByRole('radio', { name: /^Full system sound/ });
    expect(system).toHaveProperty('disabled', true);
    expect(system.closest('label')?.textContent).toMatch(/isn’t available on this system yet/);
    expect(screen.getByRole('radio', { name: /^Don’t share sound/ })).toHaveProperty(
      'checked',
      true,
    );
  });

  it('says when the server does not let the member share audio', () => {
    renderPicker({ audio: 'notAllowed' });
    expect(screen.getByText('This server doesn’t let you share audio.')).toBeTruthy();
  });

  it('takes no choice for half a second after it shows', () => {
    const choose = renderPicker({}, false);
    fireEvent.click(screen.getByText('Editor'));
    fireEvent.doubleClick(screen.getByText('Editor'));
    const live = screen.getByRole('button', { name: 'Go live' });
    expect(live).toHaveProperty('disabled', true);
    expect(choose).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(ARM_DELAY_MS));
    expect(live).toHaveProperty('disabled', false);
    fireEvent.click(live);
    expect(choose).toHaveBeenCalledWith({
      sourceId: 'window:8:0',
      audio: 'system',
      quality: 'standard',
    });
  });
});

describe("SharePicker, one application's sound", () => {
  const only = (name: string) => screen.getByRole('radio', { name: new RegExp(`^Only ${name}`) });

  it("offers the window's own sound first, by default, where it can be captured", () => {
    const choose = renderPicker({ appAudio: 'available' });
    expect(only('Hades II')).toHaveProperty('checked', true);
    expect(only('Hades II').closest('label')?.textContent).toMatch(/Voice chat and other apps/);
    fireEvent.click(screen.getByRole('radio', { name: 'Editor' }));
    expect(only('Editor')).toHaveProperty('checked', true);
    fireEvent.click(screen.getByRole('button', { name: 'Go live' }));
    expect(choose).toHaveBeenCalledWith({
      sourceId: 'window:8:0',
      audio: 'app',
      quality: 'standard',
    });
  });

  it("turns to the system's sound for a screen, and back for a window", () => {
    renderPicker({ appAudio: 'available' });
    fireEvent.click(tab(/^Screens/));
    fireEvent.click(screen.getByRole('radio', { name: 'Entire screen' }));
    const app = only('this application');
    expect(app).toHaveProperty('disabled', true);
    expect(app.closest('label')?.textContent).toMatch(/Choose a window/);
    expect(screen.getByRole('radio', { name: /^Full system sound/ })).toHaveProperty(
      'checked',
      true,
    );
    fireEvent.click(tab(/^Windows/));
    expect(only('this application')).toHaveProperty('checked', true);
    fireEvent.click(screen.getByRole('radio', { name: 'Hades II' }));
    expect(only('Hades II')).toHaveProperty('checked', true);
  });

  it('keeps a sound the person chose while the source allows it', () => {
    const choose = renderPicker({ appAudio: 'available' });
    fireEvent.click(screen.getByRole('radio', { name: /^Don’t share sound/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Editor' }));
    fireEvent.click(screen.getByRole('button', { name: 'Go live' }));
    expect(choose).toHaveBeenCalledWith({
      sourceId: 'window:8:0',
      audio: 'none',
      quality: 'standard',
    });
  });

  it.each([
    ['unsupported', /Windows only/],
    ['oldWindows', /Windows 10 version 2004/],
    ['missing', /capture helper/],
    ['notAllowed', /doesn’t let you share audio/],
  ] as const)('stays disabled with the reason when %s', (appAudio, reason) => {
    renderPicker({ appAudio });
    expect(only('Hades II')).toHaveProperty('disabled', true);
    expect(only('Hades II').closest('label')?.textContent).toMatch(reason);
    expect(screen.getByRole('radio', { name: /^Full system sound/ })).toHaveProperty(
      'checked',
      true,
    );
  });
});
