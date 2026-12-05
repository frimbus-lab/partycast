import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { returnFocus } from './return-focus';
import { LEAVE_GRACE, TOOLTIP_DELAY, Tooltip } from './Tooltip';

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
    await wait(LEAVE_GRACE);
    expect(screen.queryByRole('tooltip')).toBeNull();
    vi.setSystemTime(Date.now() + 1000);
  });

  it('describes its control from the start when it says more than its name', () => {
    const button = renderButton('Members', 'Show members (Ctrl+U)');
    const described = document.getElementById(button.getAttribute('aria-describedby') ?? '');
    expect(described?.textContent).toBe('Show members (Ctrl+U)');
  });

  it('keeps what else describes its control', () => {
    render(
      <Tooltip content="Leave (Ctrl+L)">
        <button type="button" aria-describedby="hint">
          Leave
        </button>
      </Tooltip>,
    );
    const ids = screen.getByRole('button').getAttribute('aria-describedby')?.split(' ');
    expect(ids?.[0]).toBe('hint');
    expect(ids).toHaveLength(2);
  });

  it('shows at once on keyboard focus, and Escape hides it and does nothing else', () => {
    const button = renderButton('Members', 'Show members');
    act(() => button.focus());
    expect(screen.getByRole('tooltip')).toBeDefined();
    const below = vi.fn();
    document.addEventListener('keydown', below);
    fireEvent.keyDown(document, { key: 'Escape' });
    document.removeEventListener('keydown', below);
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(below).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + 1000);
  });

  it('does not show for focus a closing menu or dialog hands back, so Escape passes', () => {
    const button = renderButton('Members', 'Show members');
    act(() => returnFocus(button));
    expect(document.activeElement).toBe(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
    const below = vi.fn();
    document.addEventListener('keydown', below);
    fireEvent.keyDown(document, { key: 'Escape' });
    document.removeEventListener('keydown', below);
    expect(below).toHaveBeenCalledOnce();
    act(() => button.blur());
    act(() => button.focus());
    expect(screen.getByRole('tooltip')).toBeDefined();
    vi.setSystemTime(Date.now() + 1000);
  });

  it('stays while the pointer crosses to it, and hides once the pointer is gone', async () => {
    const button = renderButton('Settings');
    fireEvent.mouseEnter(button);
    await wait(TOOLTIP_DELAY);
    fireEvent.mouseLeave(button);
    await wait(LEAVE_GRACE / 2);
    fireEvent.mouseEnter(screen.getByRole('tooltip'));
    await wait(LEAVE_GRACE);
    expect(screen.getByRole('tooltip')).toBeDefined();
    fireEvent.mouseLeave(screen.getByRole('tooltip'));
    await wait(LEAVE_GRACE);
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
    await wait(LEAVE_GRACE);
    fireEvent.mouseEnter(button);
    expect(screen.getByRole('tooltip')).toBeDefined();
  });

  it('never shows when the pointer leaves before the delay', async () => {
    vi.setSystemTime(Date.now() + 1000);
    const button = renderButton('Quick');
    fireEvent.mouseEnter(button);
    fireEvent.mouseLeave(button);
    await wait(TOOLTIP_DELAY + LEAVE_GRACE);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});
