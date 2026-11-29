import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TOOLTIP_DELAY, Tooltip } from './Tooltip';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function renderButton(label: string, content = label) {
  render(
    <Tooltip content={content} side="right">
      <button type="button" aria-label={label}>
        ?
      </button>
    </Tooltip>,
  );
  return screen.getByRole('button', { name: label });
}

/** Lets the hover delay pass, and moves the clock past the "just hid" window. */
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe('the tooltip', () => {
  it('shows after the pointer rests on its control, and hides when it leaves', async () => {
    const button = renderButton('Settings');
    fireEvent.mouseEnter(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
    await wait(TOOLTIP_DELAY);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.textContent).toBe('Settings');
    expect(tooltip.className).toContain('tooltip--');
    // Its text is the button's name already, so it does not describe it twice.
    expect(button.getAttribute('aria-describedby')).toBeNull();
    fireEvent.mouseLeave(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
    vi.setSystemTime(Date.now() + 1000);
  });

  it('shows at once on keyboard focus, describes its control, and hides on Escape', () => {
    const button = renderButton('Members', 'Show members (Ctrl+Shift+M)');
    act(() => button.focus());
    const tooltip = screen.getByRole('tooltip');
    expect(button.getAttribute('aria-describedby')).toBe(tooltip.id);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    vi.setSystemTime(Date.now() + 1000);
  });

  it('hides when its control is pressed or loses focus', () => {
    const button = renderButton('Add a server');
    act(() => button.focus());
    expect(screen.getByRole('tooltip')).toBeDefined();
    fireEvent.pointerDown(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => button.focus());
    act(() => button.blur());
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('skips the delay when moving from one tooltip to the next', async () => {
    vi.setSystemTime(Date.now() + 1000);
    const button = renderButton('First');
    fireEvent.mouseEnter(button);
    await wait(TOOLTIP_DELAY);
    fireEvent.mouseLeave(button);
    fireEvent.mouseEnter(button);
    expect(screen.getByRole('tooltip')).toBeDefined();
  });

  it('never shows when the pointer leaves before the delay', async () => {
    vi.setSystemTime(Date.now() + 1000);
    const button = renderButton('Quick');
    fireEvent.mouseEnter(button);
    fireEvent.mouseLeave(button);
    await wait(TOOLTIP_DELAY);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});
