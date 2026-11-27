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
  },
  { id: 'window:7:0', name: 'Editor', kind: 'window', thumbnail: '' },
];

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Renders the picker; `armed` waits out the delay before it takes a choice. */
function renderPicker(
  request: Partial<Pick<PickerRequest, 'sources' | 'audio'>> = {},
  armed = true,
) {
  const choose = vi.fn();
  render(
    <I18nContext value={createTranslator('en')}>
      <SharePicker request={{ sources: SOURCES, audio: 'available', ...request }} choose={choose} />
    </I18nContext>,
  );
  if (armed) {
    act(() => vi.advanceTimersByTime(ARM_DELAY_MS));
  }
  return choose;
}

describe('SharePicker', () => {
  it('lists screens and windows, and shares the one chosen, with audio if asked', () => {
    const choose = renderPicker();
    expect(screen.getByRole('radiogroup', { name: 'Screens' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Entire screen' })).toHaveProperty('checked', false);
    expect(screen.getByRole('button', { name: 'Share' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('radio', { name: 'Editor' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Share your computer’s audio/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(choose).toHaveBeenCalledWith({ sourceId: 'window:7:0', audio: true });
  });

  it('shares on a double click, and nothing on Cancel or Escape', () => {
    const choose = renderPicker();
    fireEvent.click(screen.getByText('Entire screen'));
    fireEvent.doubleClick(screen.getByText('Entire screen'));
    expect(choose).toHaveBeenLastCalledWith({ sourceId: 'screen:0:0', audio: false });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(choose).toHaveBeenLastCalledWith(null);
    choose.mockClear();
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Editor' }), { key: 'Escape' });
    expect(choose).toHaveBeenCalledWith(null);
  });

  it('says why audio cannot be shared', () => {
    renderPicker({ audio: 'unsupported' });
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText(/isn’t available on this system yet/)).toBeTruthy();
  });

  it('takes no choice for half a second after it shows', () => {
    const choose = renderPicker({}, false);
    fireEvent.click(screen.getByText('Entire screen'));
    fireEvent.doubleClick(screen.getByText('Entire screen'));
    const share = screen.getByRole('button', { name: 'Share' });
    expect(share).toHaveProperty('disabled', true);
    expect(choose).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(ARM_DELAY_MS));
    expect(share).toHaveProperty('disabled', false);
    fireEvent.click(share);
    expect(choose).toHaveBeenCalledWith({ sourceId: 'screen:0:0', audio: false });
  });

  it('says when the server does not let the member share audio', () => {
    renderPicker({ audio: 'notAllowed' });
    expect(screen.getByText('This server doesn’t let you share audio.')).toBeTruthy();
  });
});
